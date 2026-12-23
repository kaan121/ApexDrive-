package expo.modules.apexdrive

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import java.io.File
import java.io.FileWriter

// Üç hali var:
//  - Kayıt: GPS saniyede bir, noktalar "zaman,enlem,boylam,hız,doğruluk,yön" satırları olarak dosyaya yazılır.
//  - Hareket bekleme: düşük güçle (10 sn) konum izlenir, dosyaya yazılmaz. Hareket şüphesi ya da "araçta" olayı gelirse GPS ile doğrulanır
//    (şüphede en çok 45 sn, "araçta" olayında 90 sn): hız yetmez, konumların düz bir çizgide ilerlemesi de gerekir. Gerçek hareket yoksa
//    (GPS kayması) boşa çıkar, art arda boşa çıkarsa bekleme süresi uzar, 5. kez olursa servis 1 saat susar. Doğrulama sırasındaki konumlar kayda eklenir.
//  - Kapalı.
// Kayıt/bekleme/doğrulama süreleri sayaçla da denetlenir, konum hiç gelmese bile GPS açık kalmaz.
class DriveService : Service() {
  private var client: FusedLocationProviderClient? = null
  private var out: FileWriter? = null
  private var lastMove = 0L
  private var pts = 0 // TEŞHİS
  private var bad = 0 // TEŞHİS
  private var waiting = false
  private var anchor: Location? = null
  private var waitSince = 0L
  private var waitLimit = WAIT_MS
  private var lastLoc: Location? = null
  private val buf = ArrayDeque<Location>() // hareket beklerken son 2 dk konum: kayıt başlayınca başa eklenir
  private var verifying = false
  private var verifyStart = 0L
  private var goodRun = 0
  private val vwin = ArrayDeque<Location>() // doğrulama sırasındaki iyi konumlar
  private var verifyLimit = VERIFY_MS
  private val handler = Handler(Looper.getMainLooper())
  override fun onCreate() {
    super.onCreate()
    running = true
  }
  private val tick = object : Runnable {
    override fun run() {
      if (client == null) return
      val now = System.currentTimeMillis()
      if (waiting) {
        if (verifying) {
          if (now - verifyStart > verifyLimit) failVerify(now)
        } else if (now - waitSince > waitLimit) {
          Diag.add(this@DriveService, "hareket yok, servis durdu") // TEŞHİS
          stopSelf()
          return
        }
      } else {
        checkRecording(now)
      }
      if (client != null) handler.postDelayed(this, TICK_MS)
    }
  }

  private fun line(l: Location): String {
    val speed = if (l.hasSpeed()) l.speed else -1f
    val bearing = if (l.hasBearing()) l.bearing else -1f
    return "${l.time},${l.latitude},${l.longitude},$speed,${l.accuracy},$bearing\n"
  }

  private val callback = object : LocationCallback() {
    override fun onLocationResult(r: LocationResult) {
      val now = System.currentTimeMillis()
      if (waiting) {
        if (Store.prefs(this@DriveService).getBoolean("busy", false)) return // uygulama zaten sürüş kaydediyor
        for (l in r.locations) {
          lastLoc = l
          buf.addLast(l)
          while (buf.isNotEmpty() && l.time - buf.first().time > BUF_MS) buf.removeFirst()
          if (verifying) {
            if (checkVerify(l)) { beginRecording(true); return }
            continue
          }
          val a = anchor
          if (a == null) { anchor = l; continue }
          if (now < Store.prefs(this@DriveService).getLong("susp", 0L)) continue // art arda GPS kayması: bir süre şüphelenme
          // GPS sapmasını hareket sanmamak için eşik yüksek; şüphe olursa GPS ile doğrulanır
          if ((l.hasSpeed() && l.speed >= 3.05f && l.accuracy <= 40f) || l.distanceTo(a) > Math.max(150f, a.accuracy + l.accuracy + 80f)) {
            startVerify(VERIFY_MS, "hareket suphesi, GPS ile dogrulaniyor") // TEŞHİS
            break
          }
        }
        return
      }
      val w = out ?: return
      for (l in r.locations) {
        lastLoc = l
        if (l.accuracy > 50f) { bad++; continue }
        val speed = if (l.hasSpeed()) l.speed else -1f
        w.write(line(l))
        pts++
        if (pts == 1) Diag.add(this@DriveService, "ilk nokta alindi") // TEŞHİS
        if (speed > 1.5f) lastMove = now
      }
      w.flush()
      checkRecording(now)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null) { // sistem servisi yeniden başlattı: süren kayıt varsa devam et, yoksa gereksiz açık kalma
      goForeground()
      if (Store.activeName(this).isEmpty()) { stopSelf(); return START_NOT_STICKY }
      if (client == null) {
        client = LocationServices.getFusedLocationProviderClient(this)
        beginRecording(false)
      }
      return START_STICKY
    }
    if (intent?.action == ACTION_EXIT) { // "araçtan indi" olayı: araç hâlâ hareket halindeyse (yanlış alarm) yok say, durduysa düşük güçle bekle
      val l = lastLoc
      val moving = !waiting && l != null && System.currentTimeMillis() - l.time < 20000L && l.hasSpeed() && l.speed > 2.5f
      if (moving) { Diag.add(this, "CIKTI yoksayildi: arac hareket halinde") /* TEŞHİS */; return START_STICKY }
      if (client == null) { stopSelf(); return START_NOT_STICKY }
      if (waiting) { waitSince = System.currentTimeMillis(); waitLimit = GEO_WAIT_MS } else startWaiting("CIKTI, hareket bekleniyor", GEO_WAIT_MS) // TEŞHİS
      return START_STICKY
    }
    if (intent?.action == ACTION_FINISH) { // kullanıcı uygulamadan bitirdi: kayıt biter ama servis hareket beklemeye geçer
      if (client == null) { stopSelf(); return START_NOT_STICKY }
      if (!waiting) startWaiting("kayit bitti, hareket bekleniyor", WAIT_MS) // TEŞHİS
      return START_STICKY
    }
    if (intent?.action == ACTION_WAIT) { // park alanından çıkıldı: kayıt yok, düşük güçle hareket bekle
      goForeground()
      if (client == null) {
        client = LocationServices.getFusedLocationProviderClient(this)
        startWaiting("park alanindan cikildi, hareket bekleniyor", GEO_WAIT_MS) // TEŞHİS
      }
      return START_STICKY
    }
    goForeground()
    if (client == null) { // "araçta" olayı: kayıt hemen başlamaz, önce GPS ile hareket doğrulanır
      client = LocationServices.getFusedLocationProviderClient(this)
      waiting = true
      anchor = null
      buf.clear()
      waitLimit = GEO_WAIT_MS
      waitSince = System.currentTimeMillis()
      startVerify(AR_VERIFY_MS, "aracta olayi, GPS ile dogrulaniyor") // TEŞHİS
    } else if (waiting && !verifying) {
      startVerify(AR_VERIFY_MS, "aracta olayi, GPS ile dogrulaniyor") // TEŞHİS
    }
    return START_STICKY
  }

  // GPS ile hareketi doğrular. Kayma, bir kez düz bir çizgide "kayıp" sahte hız üretebildiği için şartlar sıkı:
  //  - hızlı yol: 8 iyi konumda art arda 11 km/s üstü hız, en az 15 sn süren kanıt ve son 10 konumda 30 m düz ilerleme
  //  - yavaş yol: 30 konumda 80 m düz ilerleme ve son 10 konumda hâlâ 15 m ilerleme (hareket sürüyor olmalı)
  // Fiziksel olarak mümkün olmayan hız (200 km/s üstü) ya da konumlar arası ani hız sıçraması görülürse kanıt sıfırlanır.
  private fun checkVerify(l: Location): Boolean {
    if (l.accuracy > 30f) return false
    val p = vwin.lastOrNull()
    if ((l.hasSpeed() && l.speed > 55f) || (p != null && l.hasSpeed() && p.hasSpeed() && (l.time - p.time) in 1L..2500L && Math.abs(l.speed - p.speed) > 6f)) {
      vwin.clear()
      goodRun = 0
      return false
    }
    vwin.addLast(l)
    while (vwin.size > 30) vwin.removeFirst()
    if (l.hasSpeed() && l.speed >= 3.05f) goodRun++ else goodRun = 0
    val span = l.time - vwin.first().time
    return (goodRun >= 8 && span >= 15000L && straight(30f, 10)) || (straight(80f, 30) && straight(15f, 10))
  }

  // Son n konum düz bir çizgide mi? Yer değiştirme, katedilen yolun en az %70'i olmalı
  private fun straight(minNet: Float, n: Int): Boolean {
    if (vwin.size < n) return false
    val s = vwin.size - n
    var len = 0f
    for (i in s + 1 until vwin.size) len += vwin[i - 1].distanceTo(vwin[i])
    val net = vwin[s].distanceTo(vwin[vwin.size - 1])
    return net >= minNet && net >= 0.7f * len
  }

  private fun startVerify(limit: Long, msg: String) {
    verifying = true
    verifyStart = System.currentTimeMillis()
    verifyLimit = limit
    goodRun = 0
    vwin.clear()
    Diag.add(this, msg)
    requestUpdates(true)
  }

  // Doğrulanamadı (GPS kayması): düşük güce dön, art arda olursa bekleme süresini uzat
  private fun failVerify(now: Long) {
    verifying = false
    val p = Store.prefs(this)
    var fc = if (now - p.getLong("lf", 0L) > 2700000L) 0 else p.getInt("fc", 0)
    fc++
    val back = Math.min(1200000L, 120000L shl Math.min(fc - 1, 4))
    p.edit().putInt("fc", fc).putLong("lf", now).putLong("susp", now + (if (fc >= MAX_FALSE) 3600000L else back)).apply()
    anchor = lastLoc // yeni referans: kayma birikip yeniden tetiklemesin
    buf.clear()
    Diag.add(this, "GPS kaymasi, hareket yok (" + fc + ". kez), " + (if (fc >= MAX_FALSE) "1 saat susuluyor" else (back / 60000).toString() + " dk bekleniyor")) // TEŞHİS
    requestUpdates(false)
    if (fc >= MAX_FALSE) stopSelf()
  }

  private fun checkRecording(now: Long) {
    if (out == null) return
    if (now - lastMove > IDLE_MS) startWaiting("5 dk hareketsiz, kayit bitti, hareket bekleniyor: " + pts + " nokta, " + bad + " zayif konum atildi", WAIT_MS) // TEŞHİS
  }

  // Yeni kayıt başlatır (süren yakın tarihli kayıt varsa ona devam eder). confirmed: hareket GPS ile doğrulandı
  private fun beginRecording(confirmed: Boolean) {
    val p = Store.prefs(this)
    var name = Store.activeName(this)
    val fresh = name.isEmpty()
    if (fresh) name = "trip_${System.currentTimeMillis()}_${p.getString("veh", "v0")}.jsonl"
    p.edit().putString("cur", name).putBoolean("rec", true).apply()
    if (confirmed) p.edit().putInt("fc", 0).apply()
    try { out?.close() } catch (e: Exception) {}
    out = FileWriter(File(Store.dir(this), name), true)
    waiting = false
    verifying = false
    anchor = null
    pts = 0
    bad = 0
    lastMove = System.currentTimeMillis()
    var added = 0
    if (fresh) {
      for (l in buf) { if (l.accuracy <= 50f) { out?.write(line(l)); pts++; added++ } }
      out?.flush()
    }
    buf.clear()
    Geo.clear(this)
    Diag.add(this, "kayit basladi, arac " + p.getString("veh", "v0") + (if (confirmed) " (GPS dogruladi)" else "") + (if (added > 0) ", " + added + " nokta tampondan eklendi" else "")) // TEŞHİS
    goForeground()
    requestUpdates(true)
  }

  // Kaydı bitirir, servisi açık tutup düşük güçle hareket bekler
  private fun startWaiting(msg: String, limit: Long) {
    try { out?.close() } catch (e: Exception) {}
    out = null
    Store.prefs(this).edit().putBoolean("rec", false).apply()
    Diag.add(this, msg) // TEŞHİS
    waiting = true
    verifying = false
    anchor = null
    buf.clear()
    waitLimit = limit
    waitSince = System.currentTimeMillis()
    goForeground()
    requestUpdates(false)
  }

  private fun requestUpdates(high: Boolean) {
    val req = if (high) {
      LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000L).setMinUpdateIntervalMillis(1000L).build()
    } else {
      LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, 10000L).setMinUpdateIntervalMillis(5000L).build()
    }
    try {
      client?.requestLocationUpdates(req, callback, Looper.getMainLooper())
      handler.removeCallbacks(tick)
      handler.postDelayed(tick, TICK_MS)
    } catch (e: SecurityException) {
      Diag.add(this, "konum izni yok, servis durdu") // TEŞHİS
      stopSelf()
    }
  }

  private fun goForeground() {
    val nm = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel(CH, "Sürüş kaydı", NotificationManager.IMPORTANCE_LOW))
    val icon = resources.getIdentifier("notification_icon", "drawable", packageName).takeIf { it != 0 } ?: applicationInfo.icon
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE) }
    val n = NotificationCompat.Builder(this, CH)
      .setSmallIcon(icon)
      .setContentTitle("ApexDrive")
      .setContentText(if (waiting) "Sürüş bekleniyor" else "Sürüşün kaydediliyor")
      .setOngoing(true)
      .setContentIntent(open)
      .build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(NID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) else startForeground(NID, n)
  }

  override fun onDestroy() {
    Diag.add(this, "servis durdu: " + pts + " nokta, " + bad + " zayif konum atildi") // TEŞHİS
    running = false
    handler.removeCallbacks(tick)
    client?.removeLocationUpdates(callback)
    client = null
    try { out?.close() } catch (e: Exception) {}
    out = null
    Store.prefs(this).edit().putBoolean("rec", false).apply()
    val l = lastLoc
    val on = Store.prefs(this).getBoolean("enabled", false)
    if (l != null && on) Geo.set(this, l.latitude, l.longitude) // aracın durduğu yerden çıkılınca yeniden haber ver
    else if (on) Geo.ensure(applicationContext)
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    const val ACTION_FINISH = "expo.modules.apexdrive.FINISH"
    const val ACTION_WAIT = "expo.modules.apexdrive.WAIT"
    const val ACTION_EXIT = "expo.modules.apexdrive.EXIT"
    @Volatile var running = false
    private const val CH = "apexdrive_drive"
    private const val NID = 4107
    private const val IDLE_MS = 300000L
    private const val WAIT_MS = 300000L
    private const val GEO_WAIT_MS = 300000L
    private const val BUF_MS = 120000L
    private const val VERIFY_MS = 45000L
    private const val AR_VERIFY_MS = 90000L
    private const val TICK_MS = 15000L
    private const val MAX_FALSE = 5
    fun start(c: Context) { ContextCompat.startForegroundService(c, Intent(c, DriveService::class.java)) }
    fun stop(c: Context) { c.stopService(Intent(c, DriveService::class.java)) }
    fun exit(c: Context) { if (running) c.startService(Intent(c, DriveService::class.java).setAction(ACTION_EXIT)) }
    fun wait(c: Context) { ContextCompat.startForegroundService(c, Intent(c, DriveService::class.java).setAction(ACTION_WAIT)) }
  }
}
