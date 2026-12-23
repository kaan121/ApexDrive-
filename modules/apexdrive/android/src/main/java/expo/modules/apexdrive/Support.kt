package expo.modules.apexdrive

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionRequest
import com.google.android.gms.location.ActivityTransitionResult
import com.google.android.gms.location.DetectedActivity
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationServices
import android.os.SystemClock
import java.io.File

object Store {
  fun prefs(c: Context) = c.getSharedPreferences("apexdrive_native", Context.MODE_PRIVATE)
  fun dir(c: Context): File = File(c.filesDir, "apexdrive_trips").apply { mkdirs() }

  // Kayıt dosyasını uygulamanın okuyacağı JSON'a çevirir: {id, veh, n: toplam nokta, pts: [from'dan sonraki noktalar: [zaman, enlem, boylam, hız, doğruluk, yön]]}
  fun tripJson(f: File, from: Int = 0): String {
    val num = Regex("^[-0-9.,E]+$")
    // Son satır yarım kalmış olabilir (dosyanın sonu "\n" değilse), o yüzden atılır
    val lines = f.readText().split("\n").dropLast(1).filter { ln -> ln.count { ch -> ch == ',' } == 5 && num.matches(ln) }
    val veh = f.name.removeSuffix(".jsonl").split("_").getOrElse(2) { "v0" }
    return "{\"id\":\"${f.name}\",\"veh\":\"$veh\",\"n\":${lines.size},\"pts\":[${lines.drop(from).joinToString(",") { ln -> "[$ln]" }}]}"
  }

  // Şu an kaydı süren sürüşün dosya adı (yoksa boş). Sistem servisi öldürüp bayrak açık kalırsa 10 dk sonra eski sayılır.
  fun activeName(c: Context): String {
    val p = prefs(c)
    val n = p.getString("cur", "") ?: ""
    if (!p.getBoolean("rec", false) || n.isEmpty()) return ""
    return if (System.currentTimeMillis() - File(dir(c), n).lastModified() < 600000L) n else ""
  }
}

// TEŞHİS: geçici algılama kaydı (sorun bulununca kaldırılacak)
object Diag {
  private val fmt = java.text.SimpleDateFormat("dd.MM HH:mm:ss", java.util.Locale.US)
  private fun file(c: Context) = File(c.filesDir, "apexdrive_diag.txt")

  @Synchronized fun add(c: Context, msg: String) {
    try {
      val f = file(c)
      if (f.length() > 30000) f.writeText(f.readLines().takeLast(150).joinToString("\n") + "\n")
      f.appendText(fmt.format(java.util.Date()) + " " + msg + "\n")
    } catch (e: Exception) {}
  }

  fun read(c: Context): String = try { file(c).readLines().takeLast(60).reversed().joinToString("\n") } catch (e: Exception) { "" }
}

object Transitions {
  private fun pending(c: Context): PendingIntent =
    PendingIntent.getBroadcast(c, 0, Intent(c, TransitionReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)

  fun register(c: Context, done: (Boolean) -> Unit = {}) {
    Geo.ensure(c) // "araçta" haberi hiç gelmese bile park alanından çıkınca servis uyansın
    val types = listOf(ActivityTransition.ACTIVITY_TRANSITION_ENTER, ActivityTransition.ACTIVITY_TRANSITION_EXIT)
    val req = ActivityTransitionRequest(types.map {
      ActivityTransition.Builder().setActivityType(DetectedActivity.IN_VEHICLE).setActivityTransition(it).build()
    })
    try {
      ActivityRecognition.getClient(c).requestActivityTransitionUpdates(req, pending(c))
        .addOnSuccessListener { done(true) }
        .addOnFailureListener { done(false) }
    } catch (e: SecurityException) {
      done(false)
    }
  }

  fun unregister(c: Context) {
    try { ActivityRecognition.getClient(c).removeActivityTransitionUpdates(pending(c)) } catch (e: Exception) {}
  }
}

class TransitionReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    if (!ActivityTransitionResult.hasResult(i)) return
    val events = ActivityTransitionResult.extractResult(i)?.transitionEvents ?: return
    val on = Store.prefs(c).getBoolean("enabled", false)
    for (e in events) { // TEŞHİS
      if (e.activityType != DetectedActivity.IN_VEHICLE) continue
      val ad = if (e.transitionType == ActivityTransition.ACTIVITY_TRANSITION_ENTER) "GIRDI" else "CIKTI"
      val age = (SystemClock.elapsedRealtimeNanos() - e.elapsedRealTimeNanos) / 1000000000L
      Diag.add(c, "aracta " + ad + " (olay " + age + " sn once geldi)" + (if (on) "" else ", algilama kapali"))
    }
    if (!on) return
    if (Store.prefs(c).getBoolean("busy", false)) { // uygulama zaten sürüş kaydediyor
      Diag.add(c, "uygulama suruste, olay yoksayildi") // TEŞHİS
      return
    }
    // Olaylar listede zaman sırasıyla gelmeyebilir; servisi açıp hemen kapatmamak için yalnızca en yeni "araçta" olayına bakılır
    val last = events.filter { it.activityType == DetectedActivity.IN_VEHICLE }.maxByOrNull { it.elapsedRealTimeNanos } ?: return
    if (last.transitionType == ActivityTransition.ACTIVITY_TRANSITION_ENTER) DriveService.start(c) else DriveService.exit(c)
  }
}

// Servis durunca aracın durduğu yere 200 m'lik bir alan kurulur. Oradan çıkılınca servis hareket beklemeye geçer:
// "araçta" olayı geç (60 sn'ye kadar) gelse ya da hiç gelmese bile ilk metreler kaçmasın diye.
object Geo {
  private fun pending(c: Context): PendingIntent =
    PendingIntent.getBroadcast(c, 1, Intent(c, GeofenceReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)

  fun set(c: Context, lat: Double, lon: Double) {
    try {
      val g = Geofence.Builder()
        .setRequestId("park")
        .setCircularRegion(lat, lon, 200f)
        .setExpirationDuration(Geofence.NEVER_EXPIRE)
        .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT)
        .build()
      val req = GeofencingRequest.Builder().setInitialTrigger(0).addGeofence(g).build()
      LocationServices.getGeofencingClient(c).addGeofences(req, pending(c))
        .addOnFailureListener { Diag.add(c, "park alani kurulamadi") } // TEŞHİS
    } catch (e: SecurityException) {}
  }

  // Servis çalışmıyorken de (uygulama açılışı, telefon açılışı) bulunulan yere park alanı kurar
  fun ensure(c: Context) {
    if (DriveService.running || !Store.prefs(c).getBoolean("enabled", false)) return
    try {
      val src = com.google.android.gms.tasks.CancellationTokenSource()
      LocationServices.getFusedLocationProviderClient(c)
        .getCurrentLocation(com.google.android.gms.location.Priority.PRIORITY_BALANCED_POWER_ACCURACY, src.token)
        .addOnSuccessListener { l ->
          if (l != null && l.accuracy <= 300f && !DriveService.running) {
            set(c, l.latitude, l.longitude)
            Diag.add(c, "park alani kuruldu (" + l.accuracy.toInt() + " m dogruluk)") // TEŞHİS
          }
        }
    } catch (e: SecurityException) {}
  }

  fun clear(c: Context) {
    try { LocationServices.getGeofencingClient(c).removeGeofences(pending(c)) } catch (e: Exception) {}
  }
}

class GeofenceReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    val ev = GeofencingEvent.fromIntent(i) ?: return
    if (ev.hasError() || ev.geofenceTransition != Geofence.GEOFENCE_TRANSITION_EXIT) return
    Diag.add(c, "park alanindan cikildi (alan olayi geldi)") // TEŞHİS
    val p = Store.prefs(c)
    if (!p.getBoolean("enabled", false) || p.getBoolean("busy", false)) return
    Geo.clear(c)
    DriveService.wait(c)
  }
}

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    if (Store.prefs(c).getBoolean("enabled", false)) {
      Diag.add(c, "telefon acildi ya da uygulama guncellendi, algilama yeniden kuruldu") // TEŞHİS
      Transitions.register(c)
    }
  }
}
