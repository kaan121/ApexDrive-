import React, { useEffect, useMemo, useRef, useState } from 'react';
import Svg, { Path, Circle, Defs, LinearGradient, Stop, Rect, Polygon, SvgXml } from 'react-native-svg';
import * as FileSystem from 'expo-file-system/legacy';
import * as Notifications from 'expo-notifications';
import * as IntentLauncher from 'expo-intent-launcher';
import * as SplashScreen from 'expo-splash-screen';
import * as BackgroundTask from 'expo-background-task';
import { Audio, Video, ResizeMode } from 'expo-av';
import * as DocumentPicker from 'expo-document-picker';
import * as MediaLibrary from 'expo-media-library';
import * as CFG from './config';
import * as ImageManipulator from 'expo-image-manipulator';
import { GH_REPO, BUILD } from './repo';
import * as RP from './repo';
import { LOGOS } from './logos';
import { ICONS } from './icons';
import { View, Text, TouchableOpacity, FlatList, StyleSheet, ScrollView, Modal, Image, TextInput, RefreshControl, Dimensions, Platform, Linking, ActivityIndicator, Animated, Easing, PanResponder, Keyboard, Switch, AppState, BackHandler, Vibration, PermissionsAndroid, useColorScheme } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { SUPA_URL, SUPA_KEY } from './config';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import { requireNativeModule } from 'expo';
import * as TaskManager from 'expo-task-manager';
import * as ImagePicker from 'expo-image-picker';
import TextRecognition from '@react-native-ml-kit/text-recognition';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { restore, signIn, signUp, getToken, signOut, sess } from './auth';

SplashScreen.preventAutoHideAsync().catch(() => {});
const DARK = { bg: '#000000', card: '#1C1C21', line: '#2C2C34', text: '#FFFFFF', dim: '#9A9AA3', accent: '#6EC7C7', warn: '#FF9500', sel: '#2E4545' };
const LIGHT = { bg: '#F2F2F7', card: '#FFFFFF', line: '#D8D8DE', text: '#111114', dim: '#6B6B75', accent: '#2A9D9D', warn: '#E68600', sel: '#CFE8E8' };
let C = DARK, s = null, curTheme = '';
const NKEY = '@apexdrive_news', LKEY = '@apexdrive_launch', SKEY = '@apexdrive_settings', CKEY = '@apexdrive_cells', VKEY = '@apexdrive_vehicle', PKEY = '@apexdrive_profile', KEY = '@apexdrive_trips', RKEY = '@apexdrive_regions', TASK = 'apexdrive-bg', G = 9.81;

const hav = (a, b) => {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * r, dLon = (b.longitude - a.longitude) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * r) * Math.cos(b.latitude * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
const angDiff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const fmtTime = (s) => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return `${h ? h + ':' : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
const fmtDate = (t) => new Date(t).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---- Sürüş kayıtlarının depolaması ----
// Android'de tek bir kayıt 2 MB'tan büyük okunamaz, toplam depolama 6 MB'tır. Bu yüzden her sürüşün rotası
// ayrı bir kayıtta ve küçültülmüş (fark kodlamalı, ~1 m hassasiyet) biçimde tutulur; liste rotasız tutulur.
const TKEY = '@apexdrive_trips_v2', MKEY = '@apexdrive_trips_migrated', RPRE = '@apexdrive_route_';
const encRoute = (r) => {
  const o = []; let a = 0, b = 0, c = 0;
  for (const p of r || []) {
    const x = Math.round(p.latitude * 1e5), y = Math.round(p.longitude * 1e5), v = p.v == null ? -1 : Math.round(p.v);
    o.push(x - a, y - b, v - c); a = x; b = y; c = v;
  }
  return o;
};
const decRoute = (o) => {
  const r = []; let a = 0, b = 0, c = 0;
  for (let i = 0; i + 2 < (o || []).length; i += 3) {
    a += o[i]; b += o[i + 1]; c += o[i + 2];
    r.push(c < 0 ? { latitude: a / 1e5, longitude: b / 1e5 } : { latitude: a / 1e5, longitude: b / 1e5, v: c });
  }
  return r;
};
const rkey = (id) => RPRE + id;
const stored = new Map(); // id -> { r, w }: en son diske yazılan rota nesneleri (değişmeyeni tekrar yazmamak için)
let tq = Promise.resolve(), warned = false, readOnly = false;
const safeGet = async (k) => { try { return { ok: true, v: await AsyncStorage.getItem(k) }; } catch { return { ok: false, v: null }; } };
async function doPersist(list) {
  const ids = new Set(list.map((x) => x.id));
  // 1) değişen rotaları yaz  2) listeyi yaz  3) silinenlerin rotalarını temizle. Sıra önemli: liste hiçbir zaman eksik rotaya işaret etmez.
  for (const x of list) {
    const s = stored.get(x.id);
    if (s && s.r === x.route && s.w === x.raw) continue;
    const has = (x.route && x.route.length) || (x.raw && x.raw.length);
    if (!has) await AsyncStorage.removeItem(rkey(x.id));
    else await AsyncStorage.setItem(rkey(x.id), JSON.stringify({ r: encRoute(x.route), ...(x.raw && x.raw.length ? { w: encRoute(x.raw) } : {}) }));
    stored.set(x.id, { r: x.route, w: x.raw });
  }
  await AsyncStorage.setItem(TKEY, JSON.stringify(list.map(({ route, raw, ...m }) => m)));
  for (const id of [...stored.keys()]) if (!ids.has(id)) { await AsyncStorage.removeItem(rkey(id)); stored.delete(id); }
}
// Sıraya girer (üst üste çağrılar karışmaz). Başarılıysa true döner; başarısızlıkta bir kez uyarır.
function persistTrips(list) {
  if (readOnly) return Promise.resolve(false);
  const p = tq.then(() => doPersist(list)).then(() => true, () => {
    if (!warned) { warned = true; AlertX.alert('Sürüşler kaydedilemedi', 'Telefon depolaması dolu olabilir. Yer açıp tekrar dene, yeni sürüşler kaybolabilir.'); }
    return false;
  });
  tq = p;
  return p;
}
async function verifyTrips(list) {
  try {
    const meta = JSON.parse((await AsyncStorage.getItem(TKEY)) || '[]');
    if (meta.length !== list.length) return false;
    const wr = list.filter((x) => (x.route && x.route.length) || (x.raw && x.raw.length));
    const got = wr.length ? await AsyncStorage.multiGet(wr.map((x) => rkey(x.id))) : [];
    return got.every((g, i) => { const o = g[1] && JSON.parse(g[1]); return !!o && decRoute(o.r).length === (wr[i].route || []).length; });
  } catch { return false; }
}
// Sürüşleri okur. Eski biçimdeki (tek kayıt) liste varsa güvenle yeni biçime taşır; eskisini ancak doğrulanınca siler.
// Okuma başarısız olursa ASLA üzerine yazmaz (readOnly).
async function loadTrips() {
  let list = [], blocked = false;
  const idx = await safeGet(TKEY);
  if (idx.ok && idx.v) {
    try {
      const meta = JSON.parse(idx.v), got = meta.length ? await AsyncStorage.multiGet(meta.map((m) => rkey(m.id))) : [];
      list = meta.map((m, i) => { const o = got[i] && got[i][1] ? JSON.parse(got[i][1]) : null; return o ? { ...m, route: decRoute(o.r), ...(o.w ? { raw: decRoute(o.w) } : {}) } : { ...m, route: [] }; });
    } catch { blocked = true; }
  } else if (!idx.ok) blocked = true;
  if (blocked) { readOnly = true; return { list: [], blocked }; }
  list.forEach((x) => stored.set(x.id, { r: x.route, w: x.raw }));
  const done = await safeGet(MKEY);
  if (!(done.ok && done.v)) {
    const old = await safeGet(KEY);
    if (old.ok && !old.v) await AsyncStorage.setItem(MKEY, '1').catch(() => {});
    else if (old.ok) {
      try {
        const oldList = JSON.parse(old.v);
        if (Array.isArray(oldList)) {
          const have = new Set(list.map((x) => x.id));
          const merged = [...list, ...oldList.filter((x) => x && x.id && !have.has(x.id))].sort((a, b) => b.start - a.start);
          if ((await persistTrips(merged)) && (await verifyTrips(merged))) { await AsyncStorage.removeItem(KEY).catch(() => {}); await AsyncStorage.setItem(MKEY, '1').catch(() => {}); }
          list = merged;
        }
      } catch {}
    }
  }
  return { list, blocked };
}

// ---- Sürüş motoru: arka plan görevi ve ekran aynı veriyi kullanır ----
const fresh = (veh) => ({ t0: Date.now(), veh: veh || 'v0', rsp: 0.008, last: null, dist: 0, max: 0, movingMs: 0, acc: 0, brake: 0, corner: 0, stops: 0, maxG: 0, moved: false, stopped: false, lastEv: 0, route: [], left: 0, right: 0, maxDec: 0, maxAcc: 0, lastTurn: 0, turn: 0, latS: 0, aS: 0, stillSince: 0, kf: null, rej: 0, cdir: 0, csum: 0, cquiet: 0 });
let R = fresh();
let onTick = null;

// ---- Sürüş kaydının kalıcılığı: uygulama arka planda kapansa/yeniden açılsa bile sürüş kaybolmasın ----
const DKEY = '@apexdrive_drive';
let driving = false, endedT0 = 0, lastSave = 0, watchSub = null;
function persistDrive(force) {
  const now = Date.now();
  if (!driving || (!force && now - lastSave < 8000)) return;
  lastSave = now;
  const { kf, last, route, ...rest } = R; // yumuşatma ve son örnek yeniden başlayınca sıfırlanır
  return AsyncStorage.setItem(DKEY, JSON.stringify({ ...rest, rt: encRoute(route), savedAt: now })).catch(() => {});
}
async function loadSnap() {
  try {
    const v = await AsyncStorage.getItem(DKEY);
    if (!v) return null;
    const s = JSON.parse(v);
    if (!s || !s.t0 || s.t0 === endedT0 || Date.now() - (s.savedAt || 0) > 12 * 3600e3) return null;
    return { ...fresh(s.veh), ...s, route: s.rt ? decRoute(s.rt) : s.route || [], last: null, kf: null, stillSince: 0 };
  } catch { return null; }
}
async function reviveDrive() {
  if (driving) return true;
  const s = await loadSnap();
  if (!s) return false;
  R = s; driving = true;
  return true;
}

// ---- "Sürüşün kaydediliyor" bildirimi ----
// Android 14+ sürekli bildirimleri kullanıcı kaydırarak silebilir ve uygulama bunu engelleyemez. Bu yüzden sürüş sürerken
// bildirim silinirse en geç 10 saniye içinde yeniden gösterilir. Sürüş bitince (ya da yarım kalan sürüş kaydedilince) silinir.
const REC_ID = 'ad-recording';
let recAt = 0;
async function showRecNotice(ask) {
  try {
    if (Platform.OS !== 'android') return;
    const p = ask ? await Notifications.requestPermissionsAsync() : await Notifications.getPermissionsAsync();
    if (!p.granted) return;
    await Notifications.setNotificationChannelAsync('recording', { name: 'Sürüş kaydı', importance: Notifications.AndroidImportance.LOW });
    await Notifications.scheduleNotificationAsync({ identifier: REC_ID, content: { title: 'ApexDrive', body: 'Sürüşün kaydediliyor', sticky: true, autoDismiss: false, data: { rec: 1, to: 'drive' } }, trigger: { channelId: 'recording' } });
    recAt = Date.now();
  } catch {}
}
async function ensureRecNotice(force) {
  if (!driving || Platform.OS !== 'android') return;
  const now = Date.now();
  if (!force && now - recAt < 10000) return;
  recAt = now;
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    if (shown.some((n) => n.request.identifier === REC_ID)) return;
  } catch {}
  await showRecNotice(false);
}
async function hideRecNotice() {
  recAt = 0;
  try { await Notifications.dismissNotificationAsync(REC_ID); } catch {}
  try { await Notifications.cancelScheduledNotificationAsync(REC_ID); } catch {}
}

// ---- Otomatik sürüş (Android): yerel modül telefon "araçta" olunca konumu kendisi kaydeder, uygulama bitmiş sürüşleri içe alır ----
const WG = (() => { try { return Platform.OS === 'android' ? requireNativeModule('ApexWidget') : null; } catch { return null; } })();
const ND = (() => { try { return Platform.OS === 'android' ? requireNativeModule('ApexDrive') : null; } catch { return null; } })();
// Sürüş kaydını sürüş listesindeki kayda çevirir (canlı ve yarım kalan sürüşlerle aynı biçim)
const setBusy = (v) => { if (ND) ND.setBusy(v).catch(() => {}); }; // yerel modül: uygulama sürüş kaydederken yeni otomatik kayıt başlamasın
// Konum takibini başlatır: 'bg' arka plan, 'fg' sadece ön plan, null başlatılamadı
async function startTracking() {
  const opts = { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 };
  try {
    await Location.startLocationUpdatesAsync(TASK, { ...opts, showsBackgroundLocationIndicator: true, foregroundService: { notificationTitle: 'ApexDrive', notificationBody: 'Konum takibi açık', killServiceOnDestroy: false } });
    return 'bg';
  } catch {
    try { watchSub = await Location.watchPositionAsync(opts, processLoc); return 'fg'; } catch { return null; }
  }
}
function buildTrip(d, interrupted) {
  finishCurve(d);
  const duration = ((interrupted ? d.savedAt || Date.now() : Date.now()) - d.t0) / 1000, mov = d.movingMs / 3600000;
  const t = { id: String(d.t0), start: d.t0, duration, dist: d.dist, max: d.max, avg: mov > 0 ? Math.min(d.dist / mov, d.max) : 0, acc: d.acc, brake: d.brake, corner: d.corner, stops: d.stops, maxG: d.maxG, route: d.route, left: d.left, right: d.right, turnsV: 2, maxDec: d.maxDec, maxAcc: d.maxAcc, still: Math.max(0, duration - d.movingMs / 1000), veh: d.veh || 'v0', auto: !!d.auto };
  t.score = driveScore(t); t.scoreV = 2;
  return t;
}
let AR = null;
let pollBusy = false; // Sürüş ekranında canlı gösterilen otomatik kaydın hesabı
// Yerel modülün kaydettiği noktaları [zaman, enlem, boylam, hız, doğruluk, yön] canlı sürüşle aynı hesaptan geçirir (d0 verilirse onun üstüne ekler)
function replayPoints(ps, veh, d0) {
  const prev = { R, onTick, lastSave, driving }, d = d0 || fresh(veh);
  if (!d0) { d.t0 = ps[0][0]; d.auto = true; }
  R = d; driving = true; onTick = null; lastSave = Infinity; // hesap sırasında ekran güncellenmesin, diske yazılmasın
  try { ps.forEach((p) => processLoc({ timestamp: p[0], coords: { latitude: p[1], longitude: p[2], speed: p[3] >= 0 ? p[3] : null, accuracy: p[4], heading: p[5] >= 0 ? p[5] : -1 } })); }
  finally { driving = prev.driving; R = prev.R; onTick = prev.onTick; lastSave = prev.lastSave; }
  return d;
}
// Bölünmüş kayıtları birleştirir: aynı araçta, öncekinin bitişi ile sonrakinin başlangıcı arası 90 sn'den kısa ve mantıklı uzaklıktaysa tek sürüş olur
const mergeRaw = (list) => {
  const out = [];
  for (const x of list) {
    const p = out[out.length - 1];
    if (p && p.veh === x.veh && p.pts.length && x.pts.length) {
      const a = p.pts[p.pts.length - 1], b = x.pts[0], gap = (b[0] - a[0]) / 1000;
      if (gap >= 0 && gap <= 90 && hav({ latitude: a[1], longitude: a[2] }, { latitude: b[1], longitude: b[2] }) * 1000 <= 40 * gap + 200) { p.pts = p.pts.concat(x.pts); p.ids.push(x.id); continue; }
    }
    out.push({ ...x, ids: [x.id] });
  }
  return out;
};
// Hangi aracın ne zaman seçili olduğunu tutar: otomatik sürüş, başladığı andaki seçili araca yazılır
const VLOG = '@apexdrive_vlog';
async function noteVehicle(vid) {
  try {
    const raw = await AsyncStorage.getItem(VLOG), l = raw ? JSON.parse(raw) : [];
    if (!l.length || l[l.length - 1].v !== vid) { l.push({ t: Date.now(), v: vid }); await AsyncStorage.setItem(VLOG, JSON.stringify(l.slice(-200))); }
  } catch {}
}
async function vehAt(ts, fallback) {
  try { let v = null; for (const e of JSON.parse((await AsyncStorage.getItem(VLOG)) || '[]')) if (e.t <= ts) v = e.v; return v || fallback; } catch { return fallback; }
}
// Kayıt, araç durduktan 5 dk sonra biter ve başta 2 dk'lık tampon taşır: baştaki/sondaki hareketsiz noktalar süreye ve durma süresine girmesin
function trimIdle(ps) {
  const mv = (p) => p[3] >= 1.5 || p[3] < 0; // hız bilinmiyorsa (-1) hareketli sayılır, yanlışlıkla kesilmesin
  const a = ps.findIndex(mv);
  let b = -1;
  for (let i = ps.length - 1; i >= 0; i--) if (mv(ps[i])) { b = i; break; }
  return a < 0 || b < a ? ps : ps.slice(Math.max(0, a - 5), Math.min(ps.length, b + 6));
}
function tripFromPoints(ps0, veh) {
  const ps = ps0 && ps0.length > 1 ? trimIdle(ps0) : ps0;
  if (!ps || ps.length < 2) { ND.addLog(`iceri aktarildi: ${ps ? ps.length : 0} nokta, cok kisa -> elendi`).catch(() => {}); return null; } // TEŞHİS
  const d = replayPoints(ps, veh);
  d.savedAt = ps[ps.length - 1][0];
  const net = d.route.length > 1 ? hav(d.route[0], d.route[d.route.length - 1]) : 0; // başlangıç-bitiş düz mesafe (km)
  const ok = d.dist >= 0.3 && d.max >= 20 && !(d.dist < 2 && net < 0.2); // GPS kayması: yerinde dururken oluşan, kendi etrafında dönen ya da kısa süre kayan sahte sürüşler atılır
  ND.addLog(`iceri aktarildi: ${ps.length} nokta (${ps0.length - ps.length} bosta kirpildi), ${d.dist.toFixed(2)} km, en yuksek ${Math.round(d.max)} km/s, zayif ${d.rA || 0}, sicrama ${d.rJ || 0}, duz ${Math.round(net * 1000)} m -> ${ok ? 'eklendi' : 'elendi'}`).catch(() => {}); // TEŞHİS
  return ok ? buildTrip(d, true) : null;
}

const bearing = (a, b) => {
  const r = Math.PI / 180, dl = (b.longitude - a.longitude) * r;
  const y = Math.sin(dl) * Math.cos(b.latitude * r), x = Math.cos(a.latitude * r) * Math.sin(b.latitude * r) - Math.sin(a.latitude * r) * Math.cos(b.latitude * r) * Math.cos(dl);
  return ((Math.atan2(y, x) / r) + 360) % 360;
};
// Viraj sayımı: aynı yönde süren yön değişimi toplamı 30°'yi geçerse bir sol/sağ viraj sayılır
function finishCurve(d) { if (Math.abs(d.csum) >= 30) { if (d.csum > 0) d.right++; else d.left++; } d.csum = 0; d.cdir = 0; d.cquiet = 0; }
function curveStep(d, sd, dt) {
  const r = sd / dt;
  if (Math.abs(r) >= 1.5) {
    const dir = r > 0 ? 1 : -1;
    if (d.cdir && dir !== d.cdir) finishCurve(d);
    d.cdir = dir; d.csum += sd; d.cquiet = 0;
  } else { d.cquiet += dt; if (d.cquiet >= 2) finishCurve(d); }
}
function turnsFromRoute(route) {
  const d = { csum: 0, cdir: 0, cquiet: 0, left: 0, right: 0 };
  if (!route || route.length < 8) return d;
  let prev = null;
  for (let i = 3; i < route.length; i++) {
    const hd = bearing(route[i - 3], route[i]), v = Math.max((route[i].v || 30) / 3.6, 3);
    if (prev != null) curveStep(d, ((hd - prev + 540) % 360) - 180, 8 / v);
    prev = hd;
  }
  finishCurve(d);
  return d;
}
// GPS konumunu doğruluk bilgisine göre yumuşatır (Kalman)
function smooth(d, c, t, v) {
  const acc = Math.max(c.accuracy || 10, 3);
  if (!d.kf) { d.kf = { lat: c.latitude, lon: c.longitude, v: acc * acc, t }; return d.kf; }
  const k = d.kf, dt = Math.max(0, (t - k.t) / 1000);
  k.v += dt * Math.pow(Math.max(v, 2), 2);
  const g = k.v / (k.v + acc * acc);
  k.lat += g * (c.latitude - k.lat); k.lon += g * (c.longitude - k.lon); k.v *= 1 - g; k.t = t;
  return k;
}
function processLoc(loc) {
  if (!driving) return;
  const c = loc.coords, t = loc.timestamp, d = R;
  if (c.accuracy > (d.auto ? 40 : 22)) { d.rA = (d.rA || 0) + 1; return; } // otomatik kayıtta yerel katman 50 m üstünü zaten eledi; 22-40 m arası noktalar mesafeyi kaybettirmesin
  const dt = d.last ? (t - d.last.t) / 1000 : 0;
  const v = c.speed != null && c.speed >= 0 ? c.speed : dt > 0 ? Math.min((hav(d.last.c, c) * 1000) / dt, 80) : 0;
  if (d.last && d.kf) { // GPS sıçraması: mantıksız uzak nokta atılır
    const jump = hav({ latitude: d.kf.lat, longitude: d.kf.lon }, c) * 1000;
    if (dt > 0 && jump > (Math.max(v, d.last.v) + 3) * dt * 2 + c.accuracy + 15 && d.rej < 4) { d.rej++; d.rJ = (d.rJ || 0) + 1; return; }
  }
  d.rej = 0;
  const kf = smooth(d, c, t, v), pos = { latitude: kf.lat, longitude: kf.lon };
  const hd = c.heading >= 0 && v > 1.5 ? c.heading : d.last && v > 2 && hav(d.last.pos, pos) > 0.003 ? bearing(d.last.pos, pos) : -1;
  if (d.last && dt >= 0.5 && dt < 10) {
    if (v > 1) { d.dist += (((v + d.last.v) / 2) * dt) / 1000; d.movingMs += dt * 1000; }
    const a = Math.max(-12, Math.min(12, (v - d.last.v) / dt));
    let lat = 0, sd = 0;
    if (hd >= 0 && d.last.hd >= 0 && v > 2 && d.last.v > 2) { sd = ((hd - d.last.hd + 540) % 360) - 180; lat = v * (Math.abs(sd) * Math.PI / 180) / dt; }
    curveStep(d, sd, dt);
    d.latS = d.latS * 0.6 + lat * 0.4; d.aS = d.aS * 0.5 + a * 0.5;
    // Olaylar yumuşatılmış ivmeden sayılır: tek saniyelik GPS hız sıçramaları sahte fren/hızlanma sayılmasın
    d.maxAcc = Math.max(d.maxAcc, Math.min(d.aS, 8)); d.maxDec = Math.max(d.maxDec, Math.min(-d.aS, 8));
    if (t - d.lastEv > 3000) {
      if (d.aS > 2.5) { d.acc++; d.lastEv = t; }
      else if (d.aS < -3) { d.brake++; d.lastEv = t; }
      else if (d.latS > 3) { d.corner++; d.lastEv = t; }
    }
    d.maxG = Math.max(d.maxG, Math.min(Math.sqrt(d.aS * d.aS + d.latS * d.latS) / G, 2.5));
  }
  if (d.last && dt >= 10 && dt < 90 && Math.max(v, d.last.v) > 1.5) { const gd = hav(d.last.pos, pos); if (gd * 1000 < (Math.max(v, d.last.v) + 5) * dt * 1.5 + 30) d.dist += gd; } // noktalar arasında boşluk kalırsa (zayıf sinyal) kat edilen mesafe kaybolmasın
  if (v >= 2) { d.moved = true; d.stopped = false; d.stillSince = 0; }
  else if (v < 1) { if (!d.stillSince) d.stillSince = t; if (d.moved && !d.stopped && t - d.stillSince >= 4000) { d.stops++; d.stopped = true; } }
  if (v * 3.6 < 400 && v > 1) d.max = Math.max(d.max, v * 3.6);
  const lp = d.route[d.route.length - 1];
  const back = lp && v > 3 && c.heading >= 0 && angDiff(bearing(lp, pos), c.heading) > 100; // geri sapan titreşim noktaları atılır
  if (!lp || (v > 2 && hav(lp, pos) > (d.rsp || 0.008) && !back)) {
    d.route.push({ latitude: pos.latitude, longitude: pos.longitude, v: Math.round(v * 3.6) });
    // Uzun sürüşte rotayı kesme: 4000 noktaya gelince noktaları seyrelt ve aralığı ikiye katla
    if (d.route.length >= 4000) { d.route = d.route.filter((_, i, a) => i % 2 === 0 || i === a.length - 1); d.rsp = (d.rsp || 0.008) * 2; }
  }
  d.last = { c, t, v, hd, pos };
  persistDrive();
  onTick && onTick();
}
// Rotayı yola oturtma (OpenStreetMap yol verisi, OSRM)
async function snapRoute(route) {
  if (!route || route.length < 5) return null;
  const step = Math.max(1, Math.ceil(route.length / 360)), pts = route.filter((_, i) => i % step === 0 || i === route.length - 1), out = [];
  for (let a = 0; a < pts.length - 1; a += 80) {
    const seg = pts.slice(a, Math.min(pts.length, a + 81));
    if (seg.length < 2) break;
    let got = null;
    try {
      const url = `https://router.project-osrm.org/match/v1/driving/${seg.map((p) => p.longitude.toFixed(5) + ',' + p.latitude.toFixed(5)).join(';')}?overview=full&geometries=geojson&gaps=ignore&tidy=true&radiuses=${seg.map(() => 30).join(';')}`;
      const j = await (await fetch(url)).json();
      if (j.code === 'Ok' && j.matchings && j.matchings.length) got = j.matchings.flatMap((m) => m.geometry.coordinates);
    } catch {}
    if (got && got.length > 1) got.forEach((g, i) => out.push({ latitude: g[1], longitude: g[0], v: seg[Math.min(seg.length - 1, Math.round((i / (got.length - 1)) * (seg.length - 1)))].v }));
    else seg.forEach((p) => out.push(p));
  }
  const k = Math.ceil(out.length / 3000);
  return out.length > 1 ? out.filter((_, i) => i % k === 0 || i === out.length - 1) : null;
}
Notifications.setNotificationHandler({ handleNotification: async (n) => { const rec = !!(n && n.request && n.request.content && n.request.content.data && n.request.content.data.rec); return { shouldShowBanner: !rec, shouldShowList: true, shouldPlaySound: !rec, shouldSetBadge: false }; } });
TaskManager.defineTask(TASK, async ({ data, error }) => {
  if (error || !data?.locations) return;
  // Uygulama yeniden başlamışsa kayıtlı sürüşe devam et; kayıtlı sürüş yoksa takibi durdur (hayalet kayıt olmasın)
  if (!driving && !(await reviveDrive())) { try { await Location.stopLocationUpdatesAsync(TASK); } catch {} hideRecNotice(); return; }
  data.locations.forEach(processLoc);
  ensureRecNotice();
});
async function fetchLatest() {
  if (!GH_REPO) return null;
  const j = await (await fetch(`https://api.github.com/repos/${GH_REPO}/releases/latest`)).json();
  const n = parseInt(String(j.tag_name).replace(/\D/g, ''), 10), apk = (j.assets || []).find((a) => a.name.endsWith('.apk'));
  return n > BUILD && apk ? { n, url: apk.browser_download_url, page: j.html_url } : null;
}
async function notifyUpdate() {
  try {
    const r = await fetchLatest();
    if (!r) return null;
    const last = parseInt((await AsyncStorage.getItem('@apexdrive_notified')) || '0', 10);
    if (r.n > last) {
      await AsyncStorage.setItem('@apexdrive_notified', String(r.n));
      await Notifications.scheduleNotificationAsync({ content: { title: 'ApexDrive yeni sürümü çıktı 🚀', body: 'Yeni özellikler hazır. Güncellemek ister misin?', data: { to: 'update' } }, trigger: null });
    }
    return r;
  } catch { return null; }
}
const UPD_TASK = 'apexdrive-update-check';
TaskManager.defineTask(UPD_TASK, async () => { await notifyUpdate(); return BackgroundTask.BackgroundTaskResult.Success; });

// ---- Yardımcılar: toplamlar ve sıralama sunucusu ----
const totals = (trips) => trips.reduce((a, t) => ({ dist: a.dist + t.dist, time: a.time + t.duration, still: a.still + (t.still || 0), n: a.n + 1, top: Math.max(a.top, t.max), left: a.left + (t.left || 0), right: a.right + (t.right || 0), brake: a.brake + t.brake, hacc: a.hacc + t.acc, dec: Math.max(a.dec, t.maxDec || 0), acc: Math.max(a.acc, t.maxAcc || 0), g: Math.max(a.g, t.maxG), stops: a.stops + t.stops }), { dist: 0, time: 0, still: 0, n: 0, top: 0, left: 0, right: 0, brake: 0, hacc: 0, dec: 0, acc: 0, g: 0, stops: 0 });
const tripsOf = (trips, vid) => trips.filter((t) => (t.veh || 'v0') === (vid || 'v0'));
// Model nesilleri: Marka|Model|etiket@başlangıç-bitiş (bitiş dahil değil, boşsa hâlâ süren). Elle yazıldığı için bazı yıllar ±1 sapabilir.
const GENS = (() => { const o = {}; `Renault|Clio|1@1990-1998,2@1998-2005,3@2005-2012,4@2012-2019,5@2019-
Renault|Megane|1@1995-2002,2@2002-2008,3@2008-2016,4@2016-
Renault|Captur|1@2013-2019,2@2019-
Renault|Symbol|1@1999-2008,2@2008-2013,3@2013-2021
Fiat|Doblo|1@2000-2010,2@2010-
Fiat|Panda|2@2003-2012,3@2012-
Fiat|Tipo|1@1988-1996,2@2015-
Volkswagen|Polo|1@1975-1981,2@1981-1994,3@1994-2001,4@2001-2009,5@2009-2017,6@2017-
Volkswagen|Golf|1@1974-1983,2@1983-1991,3@1991-1997,4@1997-2003,5@2003-2008,6@2008-2012,7@2012-2019,8@2019-
Volkswagen|Passat|B3@1988-1993,B4@1993-1996,B5@1996-2005,B6@2005-2010,B7@2010-2014,B8@2014-
Volkswagen|Jetta|5@2005-2011,6@2011-2018,7@2018-
Volkswagen|Tiguan|1@2007-2016,2@2016-
Toyota|Corolla|E100@1991-1997,E110@1997-2002,E120@2002-2007,E150@2007-2013,E170@2013-2019,E210@2019-
Toyota|Yaris|1@1999-2005,2@2005-2011,3@2011-2020,4@2020-
Toyota|Auris|1@2006-2012,2@2012-2019
Toyota|RAV4|1@1994-2000,2@2000-2005,3@2005-2012,4@2012-2018,5@2018-
Ford|Focus|1@1998-2004,2@2004-2011,3@2011-2018,4@2018-
Ford|Fiesta|4@1995-2002,5@2002-2008,6@2008-2017,7@2017-
Ford|Mondeo|1@1993-1996,2@1996-2000,3@2000-2007,4@2007-2014,5@2014-
Ford|Kuga|1@2008-2012,2@2012-2019,3@2019-
Opel|Astra|F@1991-1998,G@1998-2004,H@2004-2009,J@2009-2015,K@2015-2021,L@2021-
Opel|Corsa|B@1993-2000,C@2000-2006,D@2006-2014,E@2014-2019,F@2019-
Opel|Insignia|A@2008-2017,B@2017-
Opel|Mokka|A@2012-2020,B@2020-
Peugeot|208|1@2012-2019,2@2019-
Peugeot|308|1@2007-2013,2@2013-2021,3@2021-
Peugeot|508|1@2010-2018,2@2018-
Peugeot|2008|1@2013-2019,2@2019-
Peugeot|3008|1@2009-2016,2@2016-
Honda|Civic|7@2000-2006,8@2006-2012,9@2012-2016,10@2016-2021,11@2021-
Honda|CR-V|1@1995-2001,2@2001-2006,3@2006-2012,4@2012-2018,5@2018-
Honda|Jazz|1@2001-2008,2@2008-2015,3@2015-2020,4@2020-
Hyundai|i10|1@2008-2013,2@2013-2019,3@2019-
Hyundai|i20|1@2008-2014,2@2014-2020,3@2020-
Hyundai|i30|1@2007-2011,2@2011-2016,3@2016-
Hyundai|Elantra|4@2006-2010,5@2010-2015,6@2015-2020,7@2020-
Hyundai|Tucson|1@2004-2009,2@2009-2015,3@2015-2020,4@2020-
Hyundai|Kona|1@2017-2023,2@2023-
Kia|Picanto|1@2004-2011,2@2011-2017,3@2017-
Kia|Rio|2@2005-2011,3@2011-2017,4@2017-
Kia|Ceed|1@2006-2012,2@2012-2018,3@2018-
Kia|Sportage|3@2010-2015,4@2015-2021,5@2021-
Mercedes-Benz|A Serisi|W168@1997-2004,W169@2004-2012,W176@2012-2018,W177@2018-
Mercedes-Benz|C Serisi|W202@1993-2000,W203@2000-2007,W204@2007-2014,W205@2014-2021,W206@2021-
Mercedes-Benz|E Serisi|W210@1995-2002,W211@2002-2009,W212@2009-2016,W213@2016-2023,W214@2023-
Mercedes-Benz|S Serisi|W140@1991-1998,W220@1998-2005,W221@2005-2013,W222@2013-2020,W223@2020-
Mercedes-Benz|CLA|C117@2013-2019,C118@2019-
Mercedes-Benz|GLA|X156@2013-2020,H247@2020-
Mercedes-Benz|GLC|X253@2015-2022,X254@2022-
BMW|1 Serisi|E87@2004-2011,F20@2011-2019,F40@2019-
BMW|3 Serisi|E36@1990-1998,E46@1998-2005,E90@2005-2012,F30@2012-2019,G20@2019-
BMW|5 Serisi|E39@1995-2003,E60@2003-2010,F10@2010-2017,G30@2017-2023,G60@2023-
BMW|X1|E84@2009-2015,F48@2015-2022,U11@2022-
BMW|X3|E83@2003-2010,F25@2010-2017,G01@2017-
BMW|X5|E53@1999-2006,E70@2006-2013,F15@2013-2018,G05@2018-
Audi|A1|8X@2010-2018,GB@2018-
Audi|A3|8L@1996-2003,8P@2003-2012,8V@2012-2020,8Y@2020-
Audi|A4|B5@1994-2000,B6@2000-2004,B7@2004-2008,B8@2008-2015,B9@2015-
Audi|A5|8T@2007-2016,F5@2016-
Audi|A6|C5@1997-2004,C6@2004-2011,C7@2011-2018,C8@2018-
Audi|Q3|1@2011-2018,2@2018-
Audi|Q5|8R@2008-2017,FY@2017-
Dacia|Duster|1@2010-2018,2@2018-2024,3@2024-
Dacia|Sandero|1@2007-2012,2@2012-2020,3@2020-
Dacia|Logan|1@2004-2012,2@2012-2020,3@2020-
Nissan|Micra|K12@2002-2010,K13@2010-2017,K14@2017-
Nissan|Juke|F15@2010-2019,F16@2019-
Nissan|Qashqai|J10@2007-2013,J11@2013-2021,J12@2021-
Nissan|X-Trail|T30@2001-2007,T31@2007-2014,T32@2014-2021,T33@2021-
Škoda|Fabia|1@1999-2007,2@2007-2014,3@2014-2021,4@2021-
Škoda|Octavia|1@1996-2004,2@2004-2013,3@2013-2020,4@2020-
Škoda|Superb|1@2001-2008,2@2008-2015,3@2015-2024,4@2024-
Seat|Ibiza|3@2002-2008,4@2008-2017,5@2017-
Seat|Leon|1@1999-2005,2@2005-2012,3@2012-2020,4@2020-
Citroën|C3|1@2002-2009,2@2009-2016,3@2016-
Citroën|C4|1@2004-2010,2@2010-2018,3@2020-
Mazda|3|1@2003-2009,2@2009-2013,3@2013-2019,4@2019-
Mazda|6|1@2002-2007,2@2007-2012,3@2012-
Mazda|CX-5|1@2012-2017,2@2017-
Volvo|S60|1@2000-2010,2@2010-2018,3@2018-
Volvo|XC60|1@2008-2017,2@2017-
Volvo|XC90|1@2002-2015,2@2015-
Volvo|V40|1@1995-2004,2@2012-2019
Suzuki|Swift|3@2004-2010,4@2010-2017,5@2017-
Mini|Cooper|R50@2001-2006,R56@2006-2013,F56@2013-
Porsche|911|996@1997-2004,997@2004-2011,991@2011-2019,992@2019-
Porsche|Cayenne|955@2002-2010,958@2010-2017,9YA@2017-
Land Rover|Discovery|3@2004-2009,4@2009-2016,5@2016-
Land Rover|Evoque|1@2011-2019,2@2019-
Jeep|Compass|1@2006-2017,2@2017-`.split('\n').forEach((ln) => { const [b, m, g] = ln.split('|'); (o[b] = o[b] || {})[m] = g.split(',').map((x) => { const [l, r] = x.split('@'), [a, z] = r.split('-'); return [l, +a, z ? +z : 9999]; }); }); return o; })();
const genList = (b, m) => (GENS[b] && GENS[b][m]) || [];
const genFor = (b, m, y) => { const n = +y, g = genList(b, m).find((x) => n >= x[1] && n < x[2]); return g ? g[0] : ''; };
const genText = (x) => `${x[0]} (${x[1]}–${x[2] < 9999 ? x[2] : ''})`;
const nextCar = (car, k, v) => {
  if (k === 'brand') return { brand: v, model: '', year: car.year, gen: '' };
  const g = k === 'gen' ? genList(car.brand, car.model).find((x) => genText(x) === v) : null, n = { ...car, [k]: k === 'gen' ? (g ? g[0] : v) : v };
  if (k === 'model' || k === 'year') n.gen = genFor(n.brand, n.model, n.year);
  return n;
};
const carName = (c) => `${c.model}${c.gen ? ' ' + c.gen : ''}`;
const carOf = (v) => ({ brand: v.brand, model: v.model, year: v.year, vtype: v.vtype, gen: v.gen });
const initGarage = (p) => (p && p.car && !p.vehicles ? { ...p, vehicles: [{ id: 'v0', ...carOf(p.car) }], vid: 'v0' } : p);
const withVehicle = (p, v) => { const nv = { id: 'v' + Date.now(), ...v }; return { ...p, vehicles: [...(p.vehicles || []), nv], vid: nv.id, car: carOf(nv) }; };
const pickVehicle = (p, id) => { const v = (p.vehicles || []).find((x) => x.id === id); return v ? { ...p, vid: id, car: carOf(v) } : p; };
const updateVehicle = (p, id, v) => { const vs = (p.vehicles || []).map((x) => (x.id === id ? { ...x, ...v } : x)); const cur = vs.find((x) => x.id === p.vid); return { ...p, vehicles: vs, car: id === p.vid && cur ? carOf(cur) : p.car }; };
const dropVehicle = (p, id) => { const rest = (p.vehicles || []).filter((x) => x.id !== id); if (!rest.length) return p; const nx = rest.find((x) => x.id === p.vid) || rest[0]; return { ...p, vehicles: rest, vid: nx.id, car: carOf(nx) }; };
const fmtDur = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}sa ${m}dk` : `${m}dk`; };
const online = !!(SUPA_URL && SUPA_KEY);
const api = async (path, opt = {}) => {
  const tok = await getToken();
  return fetch(`${SUPA_URL}/rest/v1/${path}`, { ...opt, headers: { apikey: SUPA_KEY, Authorization: `Bearer ${tok || SUPA_KEY}`, 'Content-Type': 'application/json', ...(opt.headers || {}) } });
};
const register = async (username, car) => {
  if (!online) return 'ok';
  try {
    const r = await api('rpc/create_profile', { method: 'POST', body: JSON.stringify({ p_username: username, p_brand: car.brand, p_model: car.model, p_year: car.year, p_vtype: car.vtype }) });
    const j = r.ok ? await r.json() : null;
    return typeof j === 'string' ? j : 'err';
  } catch { return 'err'; }
};
const monthKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}`;
const syncProfile = (p, trips) => {
  if (!online) return;
  const tt = totals(tripsOf(trips, p.vid)), mk = monthKey(new Date()), car = p.car || {};
  const mtrips = trips.filter((t) => monthKey(new Date(t.start)) === mk), mkm = mtrips.reduce((a, t) => a + t.dist, 0), r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
  api(`profiles?username=eq.${encodeURIComponent(p.username)}`, { method: 'PATCH', body: JSON.stringify({ total_km: tt.dist, top_speed: tt.top, trips: tt.n, avg_speed: tt.time > tt.still ? tt.dist / ((tt.time - tt.still) / 3600) : 0, month_km: mkm, month_key: mk, car_brand: car.brand, car_model: car.model, car_year: car.year, vehicle_type: car.vtype }) }).catch(() => {});
  api(`profiles?username=eq.${encodeURIComponent(p.username)}`, { method: 'PATCH', body: JSON.stringify({ avg_score: r1(avgScore(tripsOf(trips, p.vid))), month_score: r1(avgScore(mtrips)) }) }).catch(() => {});
};

// ---- Bileşenler ----
// Marka logosu (telefonda gömülü, internetsiz çalışır). Logo yoksa null döner.
const WHITE_LOGOS = ['Audi', 'Citroën', 'Cupra', 'Dacia', 'Husqvarna', 'Kia', 'Nissan', 'Opel', 'Renault', 'Toyota', 'Volkswagen', 'Volvo', 'Škoda']; // koyu zeminde kaybolan koyu logolar: beyaza boyanır
const BrandLogo = ({ brand, size = 26, bare, onDark }) => LOGOS[brand] ? (bare ? <Image source={{ uri: 'data:image/png;base64,' + LOGOS[brand] }} style={[{ width: size, height: size }, onDark && WHITE_LOGOS.includes(brand) && { tintColor: '#fff' }]} resizeMode="contain" /> :
  <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
    <Image source={{ uri: 'data:image/png;base64,' + LOGOS[brand] }} style={{ width: size * 0.82, height: size * 0.82 }} resizeMode="contain" />
  </View>
) : null;
const VIcon = ({ v }) => (LOGOS[v.brand] ? <BrandLogo brand={v.brand} size={34} /> : v.vtype === 'moto' ? <MaterialCommunityIcons name="motorbike" size={26} color={C.accent} /> : <Ionicons name="car-sport" size={26} color={C.accent} />);
const Ico = ({ k, w = 64, h = 64 }) => <Image source={{ uri: 'data:image/webp;base64,' + ICONS[k] }} style={{ width: w, height: h }} resizeMode="contain" />;
const Grid = ({ children }) => <View style={s.grid}>{children}</View>;
const Card = ({ icon, color, label, value, unit, wide, onPress }) => {
  const Wrap = onPress ? TouchableOpacity : View;
  return (
    <Wrap style={[s.card, wide && { flexBasis: '100%' }]} {...(onPress ? { onPress } : {})}>
      <Ionicons name={icon} size={26} color={color} />
      <Text style={s.cLabel}>{label}</Text>
      <Text style={s.cValue}>{value}{unit ? <Text style={s.cUnit}> {unit}</Text> : null}</Text>
    </Wrap>
  );
};

function TripStats({ t }) {
  return (
    <Grid>
      <Card wide icon="ribbon" color={scoreInfo(tripScore(t))[1]} label={`Sürüş puanı · ${scoreInfo(tripScore(t))[0]}`} value={tripScore(t)} unit="/ 100" />
      <Card icon="navigate" color={C.accent} label="Mesafe" value={t.dist.toFixed(1)} unit="km" />
      <Card icon="time" color={C.warn} label="Süre" value={fmtTime(t.duration)} />
      <Card wide icon="pause-circle" color="#BF5AF2" label="Durma süresi" value={fmtDur(t.still || 0)} />
      <Card icon="flash" color="#FF453A" label="Maks. hız" value={Math.round(t.max)} unit="km/s" />
      <Card icon="speedometer" color="#34C759" label="Ort. hız" value={Math.round(Math.min(t.avg, t.max))} unit="km/s" />
      <Card icon="arrow-undo" color="#5B5BE0" label="Sol dönüş" value={t.left || 0} />
      <Card icon="arrow-redo" color="#FF2D55" label="Sağ dönüş" value={t.right || 0} />
      <Card icon="alert-circle" color="#E5575A" label="Fren" value={t.brake} />
      <Card icon="rocket" color={C.warn} label="Sert hızlanma" value={t.acc} />
      <Card icon="arrow-down-circle" color="#FF453A" label="Maks. yavaşlama" value={(t.maxDec || 0).toFixed(1)} unit="m/s²" />
      <Card icon="arrow-up-circle" color="#34C759" label="Maks. ivme" value={(t.maxAcc || 0).toFixed(1)} unit="m/s²" />
      <Card wide icon="speedometer-outline" color={C.warn} label="Tepe G-Kuvveti" value={t.maxG.toFixed(2)} unit="G" />
    </Grid>
  );
}

// ---- Özelleştirme: tema ve vurgu rengi ----
const hslHex = (h, s, l) => { const a = s * Math.min(l, 1 - l), f = (n) => { const k = (n + h / 30) % 12; return Math.round((l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0'); }; return `#${f(0)}${f(8)}${f(4)}`; };
const hexHsl = (hex) => {
  const n = parseInt(hex.slice(1), 16), r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  return { h, s, l };
};
const mixHex = (a, b, t) => { const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16), ch = (sh) => Math.round(((A >> sh) & 255) * (1 - t) + ((B >> sh) & 255) * t); return `#${[16, 8, 0].map((sh) => ch(sh).toString(16).padStart(2, '0')).join('')}`; };
const ME_ICONS = [['dot', 'Nokta'], ['arrow', 'Ok'], ['pin', 'İğne'], ['veh', 'Araç'], ['veh3d', 'Araç 3D']];
const meSvg = (k, c, vt) => {
  const o = (b) => `<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg">${b}</svg>`, moto = vt === 'moto';
  const grad = `<defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".35"/><stop offset=".35" stop-color="${c}"/><stop offset=".7" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity=".4"/></linearGradient></defs>`;
  if (k === 'arrow') return o(`<path d="M20 3L33 35L20 28L7 35Z" fill="${c}" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>`);
  if (k === 'pin') return o(`<path d="M20 2C12 2 7 8 7 15C7 25 20 38 20 38C20 38 33 25 33 15C33 8 28 2 20 2Z" fill="${c}" stroke="#fff" stroke-width="2.5"/><circle cx="20" cy="15" r="5" fill="#fff"/>`);
  if (k === 'veh') return o(moto ? `<rect x="18" y="3" width="4" height="8" rx="2" fill="#222"/><rect x="18" y="29" width="4" height="8" rx="2" fill="#222"/><rect x="17" y="9" width="6" height="24" rx="3" fill="${c}" stroke="#fff" stroke-width="2"/><rect x="9" y="10" width="22" height="3" rx="1.5" fill="#fff"/><circle cx="20" cy="20" r="3.5" fill="#0B1F2E"/>` : `<rect x="11" y="3" width="18" height="34" rx="8" fill="${c}" stroke="#fff" stroke-width="2"/><rect x="13.5" y="10" width="13" height="7" rx="2" fill="#0B1F2E" opacity=".85"/><rect x="13.5" y="24" width="13" height="5" rx="2" fill="#0B1F2E" opacity=".85"/>`);
  if (k === 'veh3d') return o(moto ? `${grad}<ellipse cx="22" cy="22" rx="9" ry="18" fill="#000" opacity=".25"/><rect x="18" y="2" width="4" height="9" rx="2" fill="#111"/><rect x="18" y="29" width="4" height="9" rx="2" fill="#111"/><rect x="16.5" y="8" width="7" height="26" rx="3.5" fill="url(#a)" stroke="#fff" stroke-width="1.5"/><rect x="8" y="10" width="24" height="3.5" rx="1.75" fill="#ddd" stroke="#555" stroke-width=".8"/><ellipse cx="20" cy="19" rx="3" ry="4" fill="#0B1F2E" opacity=".85"/>` : `${grad}<ellipse cx="21" cy="22" rx="14" ry="18" fill="#000" opacity=".25"/><rect x="8" y="8" width="4" height="9" rx="2" fill="#111"/><rect x="28" y="8" width="4" height="9" rx="2" fill="#111"/><rect x="8" y="25" width="4" height="9" rx="2" fill="#111"/><rect x="28" y="25" width="4" height="9" rx="2" fill="#111"/><rect x="11" y="3" width="18" height="34" rx="8" fill="url(#a)" stroke="#fff" stroke-width="1.5"/><path d="M14 10h12l-1.5 7h-9z" fill="#0B1F2E" opacity=".85"/><rect x="14.5" y="24" width="11" height="5" rx="2" fill="#0B1F2E" opacity=".85"/>`);
  return o(`<circle cx="20" cy="20" r="9" fill="${c}" stroke="#fff" stroke-width="3.5"/>`);
};
const ACCENTS = [null, '#4FA3FF', '#9B7BFF', '#FF6FB1', '#FF9F43', '#FFD60A', '#34C759', '#FF5A5F'];
function ColorBar({ value, colors, onChange, onEnd }) {
  const [W, setW] = useState(1), w = useRef(1), P = useRef({});
  P.current = { onChange, onEnd };
  const at = (e) => P.current.onChange(Math.max(0, Math.min(1, e.nativeEvent.locationX / w.current)));
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: at,
    onPanResponderMove: at,
    onPanResponderRelease: () => P.current.onEnd(),
  })).current;
  return (
    <View style={{ height: 36, marginTop: 12 }} onLayout={(e) => { w.current = e.nativeEvent.layout.width; setW(e.nativeEvent.layout.width); }} {...pan.panHandlers}>
      <View pointerEvents="none" style={{ flex: 1, flexDirection: 'row', borderRadius: 18, overflow: 'hidden' }}>{colors.map((c, i) => <View key={i} style={{ flex: 1, backgroundColor: c }} />)}</View>
      <View pointerEvents="none" style={{ position: 'absolute', top: -3, left: Math.max(0, Math.min(W - 10, value * W - 5)), width: 10, height: 42, borderRadius: 5, backgroundColor: '#fff', borderWidth: 1, borderColor: '#0008' }} />
    </View>
  );
}
function CustomizeScreen({ prefs, setPrefs, light, vt, onClose }) {
  const [hl, setHl] = useState(() => hexHsl(prefs.accent || C.accent)), hr = useRef(hl), pr = useRef(prefs);
  hr.current = hl; pr.current = { prefs, setPrefs };
  const commit = () => pr.current.setPrefs({ ...pr.current.prefs, accent: hslHex(hr.current.h, hr.current.s, hr.current.l) });
  const def = light ? LIGHT.accent : DARK.accent;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Özelleştirme</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Text style={s.sec}>Tema</Text>
          <Chips opts={[['Sistem', 'system'], ['Karanlık', 'dark'], ['Aydınlık', 'light']]} val={prefs.theme} onPick={(v) => setPrefs({ ...prefs, theme: v })} />
          <Text style={s.sec}>Vurgu rengi</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {ACCENTS.map((c) => (
              <TouchableOpacity key={String(c)} onPress={() => { setPrefs({ ...prefs, accent: c }); setHl(hexHsl(c || def)); }} style={[s.dot, { width: 40, height: 40, borderRadius: 20, backgroundColor: c || def, borderColor: (prefs.accent || null) === c ? C.text : C.line }]} />
            ))}
          </View>
          <Text style={[s.itemSub, { marginTop: 18 }]}>Ton</Text>
          <ColorBar value={hl.h / 360} colors={Array.from({ length: 24 }, (_, i) => hslHex((i * 360) / 24, hl.s, hl.l))} onChange={(v) => setHl((p) => ({ ...p, h: v * 360 }))} onEnd={commit} />
          <Text style={[s.itemSub, { marginTop: 18 }]}>Parlaklık</Text>
          <ColorBar value={(hl.l - 0.3) / 0.5} colors={Array.from({ length: 16 }, (_, i) => hslHex(hl.h, hl.s, 0.3 + (0.5 * i) / 15))} onChange={(v) => setHl((p) => ({ ...p, l: 0.3 + 0.5 * v }))} onEnd={commit} />
          <Text style={s.sec}>Haritada konum simgesi</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {ME_ICONS.map(([k, l]) => (
              <TouchableOpacity key={k} onPress={() => setPrefs({ ...prefs, meIcon: k })} style={[s.card, { flexBasis: '30%', flexGrow: 0, alignItems: 'center', paddingVertical: 14, borderWidth: 2, borderColor: (prefs.meIcon || 'dot') === k ? C.accent : 'transparent' }]}>
                <SvgXml xml={meSvg(k, C.accent, vt)} width={44} height={44} /><Text style={[s.itemSub, { marginTop: 6 }]}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
function Drive({ on, live, onStart, onStop, auto, onAuto, ask, onAsk }) {
  return (
    <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 120 }}>
      <Text style={s.title}>Sürüş</Text>
      <View style={s.speedBox}>
        <Text style={s.speed}>{Math.round(live.speed)}</Text>
        <Text style={s.speedUnit}>km/s</Text>
      </View>
      <Grid>
        <Card icon="navigate" color={C.accent} label="Mesafe" value={live.dist.toFixed(2)} unit="km" />
        <Card icon="time" color={C.warn} label="Süre" value={fmtTime(live.secs)} />
        <Card icon="flash" color="#FF453A" label="Maks. hız" value={Math.round(live.max)} unit="km/s" />
        <Card icon="speedometer-outline" color={C.warn} label="Maks. G" value={live.g.toFixed(2)} unit="G" />
      </Grid>
      <TouchableOpacity style={[s.btn, on && { backgroundColor: '#FF6B6B' }]} onPress={on ? onStop : onStart}>
        <Text style={s.btnText}>{on ? 'Sürüşü bitir' : 'Sürüşü başlat'}</Text>
      </TouchableOpacity>
      {!!ND && (<>
        <View style={[s.item, { flexDirection: 'row', alignItems: 'center', marginTop: 14, marginBottom: 0 }]}>
          <View style={{ flex: 1 }}><Text style={s.itemTitle}>Otomatik sürüş kaydı</Text><Text style={s.itemSub}>Araçta olduğunu algılayınca kendiliğinden kaydeder</Text></View>
          <Switch value={!!auto} onValueChange={onAuto} trackColor={{ false: C.line, true: C.accent }} thumbColor="#fff" />
        </View>
        <View style={[s.item, { flexDirection: 'row', alignItems: 'center', marginTop: 10, marginBottom: 0 }]}>
          <View style={{ flex: 1 }}><Text style={s.itemTitle}>Araç hatırlatması</Text><Text style={s.itemSub}>Birden fazla aracın varsa, kayıt bitince hangi araca yazıldığını sorar</Text></View>
          <Switch value={!!ask} onValueChange={onAsk} trackColor={{ false: C.line, true: C.accent }} thumbColor="#fff" />
        </View>
      </>)}
      <Text style={s.hint}>Sürerken telefonu kullanma. Trafik kurallarına uy.</Text>
    </ScrollView>
  );
}

const CAR_MAP = Object.fromEntries(`Alfa Romeo:Giulia,Giulietta,Stelvio,Tonale,MiTo;Audi:A1,A3,A4,A5,A6,Q2,Q3,Q5,Q7,TT,RS3,RS6;BMW:1 Serisi,2 Serisi,3 Serisi,4 Serisi,5 Serisi,X1,X3,X5,M2,M3,M4,M5;Chevrolet:Aveo,Cruze,Captiva,Camaro,Corvette;Citroën:C3,C4,C5,C-Elysée,Berlingo;Cupra:Formentor,Leon,Born;Dacia:Duster,Sandero,Logan,Jogger,Spring;Fiat:Egea,Linea,Punto,500,Doblo,Panda,Tipo;Ford:Fiesta,Focus,Mondeo,Kuga,Puma,Mustang,Ranger,Courier;Honda:Civic,City,Accord,Jazz,CR-V,HR-V;Hyundai:i10,i20,i30,Elantra,Bayon,Tucson,Kona,Ioniq 5;Jeep:Renegade,Compass,Wrangler,Cherokee;Kia:Picanto,Rio,Ceed,Sportage,Sorento,Stonic,EV6;Land Rover:Defender,Discovery,Evoque,Range Rover;Mazda:2,3,6,CX-3,CX-5,MX-5;Mercedes-Benz:A Serisi,C Serisi,E Serisi,S Serisi,CLA,GLA,GLC,AMG GT;Mini:Cooper,Countryman;Mitsubishi:Lancer,ASX,L200,Outlander;Nissan:Micra,Juke,Qashqai,X-Trail,GT-R,370Z;Opel:Corsa,Astra,Insignia,Mokka,Crossland,Grandland;Peugeot:208,301,308,408,508,2008,3008;Porsche:911,Cayenne,Macan,Panamera,Taycan;Renault:Clio,Megane,Taliant,Captur,Kadjar,Austral,Symbol,Fluence,Talisman,Koleos;Seat:Ibiza,Leon,Arona,Ateca;Škoda:Fabia,Scala,Octavia,Superb,Kamiq,Karoq,Kodiaq;Subaru:Impreza,WRX,Forester,XV;Suzuki:Swift,Vitara,SX4,Jimny;Tesla:Model 3,Model S,Model X,Model Y;Toyota:Yaris,Corolla,Auris,C-HR,RAV4,Hilux,Supra,GR86;Togg:T10X;Volkswagen:Polo,Golf,Passat,Jetta,Tiguan,T-Roc,Arteon,Scirocco;Volvo:S60,S90,V40,XC40,XC60,XC90`.split(';').map((x) => { const [b, m] = x.split(':'); return [b, m.split(',')]; }));
const YEARS = Array.from({ length: 48 }, (_, i) => String(2027 - i));
const MOTO_MAP = Object.fromEntries(`Aprilia:RS 660,Tuono 660,RSV4,Tuono V4;Benelli:TRK 502,Leoncino 500,302R;BMW:G 310 R,F 900 R,F 900 XR,R 1250 GS,R 1300 GS,S 1000 RR,S 1000 R;CFMOTO:250NK,450SR,650NK,800MT;Ducati:Monster,Panigale V2,Panigale V4,Multistrada V4,Streetfighter V4,Scrambler,Diavel;Harley-Davidson:Sportster S,Iron 883,Street Glide,Fat Boy,Road King;Honda:CBR250R,CBR500R,CBR650R,CBR1000RR,CB650R,CB125R,Africa Twin,PCX,Forza 350,Transalp;Husqvarna:Svartpilen 401,Vitpilen 401,Norden 901;Kawasaki:Ninja 250,Ninja 400,Ninja 650,ZX-6R,ZX-10R,Z650,Z900,Versys 650,Versys 1000;KTM:Duke 125,Duke 390,Duke 790,Duke 890,RC 390,390 Adventure,1290 Super Duke R;Kymco:Agility,Downtown,Xciting;Moto Guzzi:V7,V85 TT;MV Agusta:Brutale 800,F3;Royal Enfield:Classic 350,Himalayan,Interceptor 650,Continental GT 650,Meteor 350;Suzuki:GSX-R600,GSX-R750,GSX-R1000,GSX-S750,GSX-S1000,V-Strom 650,V-Strom 1050,Hayabusa,Burgman 400;SYM:Symphony,Joyride,Maxsym;Triumph:Street Triple,Speed Triple,Trident 660,Tiger 900,Tiger 1200,Bonneville T120,Daytona 660;Vespa:Primavera,GTS 300,Sprint;Yamaha:R25,R3,R6,R1,MT-03,MT-07,MT-09,Tracer 9,XMAX,NMAX,Tenere 700`.split(';').map((x) => { const [b, m] = x.split(':'); return [b, m.split(',')]; }));

// Yaklaşık depo hacmi (L) ve ortalama tüketim (L/100 km): model sınıfı ortalamaları. E = elektrikli (yakıt yok)
const FSEG = { a: [35, 5.5], b: [45, 6], c: [50, 6.5], d: [58, 7], e: [65, 8], s: [50, 7], m: [58, 8], l: [72, 10], p: [60, 11], v: [75, 9], x: [6, 2.3], y: [12, 3], n: [15, 4], q: [16, 5], r: [17, 6.5], t: [20, 5.5], k: [14, 6], z: [12, 4] };
const fuelSeg = (map, str) => Object.fromEntries(str.split(';').map((x) => { const [b, c] = x.split(':'); return [b, Object.fromEntries(map[b].map((m, i) => [m, c[i]]))]; }));
const FUEL_CAR = fuelSeg(CAR_MAP, `Alfa Romeo:dcmsb;Audi:bcddesmmlppp;BMW:ccddemmlpppp;Chevrolet:bcmpp;Citroën:bcdbc;Cupra:mcE;Dacia:sbbcE;Fiat:ccbavac;Ford:bcdmspvb;Honda:cbdbms;Hyundai:abccsmsE;Jeep:smll;Kia:abcmlsE;Land Rover:llml;Mazda:bcdsmp;Mercedes-Benz:cdelcmmp;Mini:bs;Mitsubishi:csvm;Nissan:bsmmpp;Opel:bcdssm;Peugeot:bbccdsm;Porsche:plmeE;Renault:bcbsmmbcdm;Seat:bcsm;Škoda:bccdsml;Subaru:cpms;Suzuki:bsss;Tesla:EEEE;Toyota:bccsmvpp;Togg:E;Volkswagen:bcdcmsdc;Volvo:decsml`), FUEL_MOTO = fuelSeg(MOTO_MAP, `Aprilia:qqrr;Benelli:tnn;BMW:yqqttrr;CFMOTO:ynqt;Ducati:qqrtrqk;Harley-Davidson:kkkkk;Honda:ynqrqytxzt;Husqvarna:nnt;Kawasaki:ynqqrqrtt;KTM:ynqqnnr;Kymco:xzz;Moto Guzzi:kt;MV Agusta:qq;Royal Enfield:nnqqn;Suzuki:qqrqrttrz;SYM:xzz;Triumph:qrqttqq;Vespa:xzx;Yamaha:yyqryqqtzxt`);
const fuelDefaults = (v) => { const g = v && (v.vtype === 'moto' ? FUEL_MOTO : FUEL_CAR)[v.brand], q = g && FSEG[g[v.model]]; return q ? { tank: q[0], cons: q[1] } : null; };
function Picker({ title, options, onPick, onClose }) {
  const [q, setQ] = useState('');
  const t = q.trim(), list = options.filter((x) => x.toLowerCase().includes(t.toLowerCase()));
  const data = t && !options.some((x) => x.toLowerCase() === t.toLowerCase()) ? [t, ...list] : list;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <View style={{ padding: 20, flex: 1 }}>
          <Text style={s.title}>{title}</Text>
          <TextInput style={[s.input, { marginTop: 0, marginBottom: 12 }]} value={q} onChangeText={setQ} placeholder="Ara ya da listede yoksa kendin yaz" placeholderTextColor={C.dim} />
          <FlatList data={data} keyExtractor={(x) => x} keyboardShouldPersistTaps="handled" renderItem={({ item }) => (
            <TouchableOpacity style={s.item} onPress={() => onPick(item)}><Text style={s.itemTitle}>{item}</Text></TouchableOpacity>
          )} />
          <TouchableOpacity onPress={onClose}><Text style={{ color: C.accent, textAlign: 'center', padding: 12 }}>Kapat</Text></TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

// ---- Sürüş puanı (0-100): fren, sert hızlanma, viraj, aşırı hız ve G kuvvetinden hesaplanır ----
const driveScore = (t) => {
  const km = Math.max(t.dist || 0, 3);
  const ev = (((t.brake || 0) * 1.2 + (t.acc || 0) * 1.0 + (t.corner || 0) * 0.8) / km) * 10;
  const pts = (t.route || []).filter((p) => p.v != null);
  // Hız: yalnızca belirgin aşım puan düşürür (otoyol sınırı 120, 140 üstü aşırı sayılır). Normal hız ve yavaş sürüş (trafik) etkilemez. En fazla 10 puan.
  const over = pts.length > 5 ? pts.filter((p) => p.v >= 140).length / pts.length : 0;
  const pen = Math.min(60, ev * 8) + Math.min(7, over * 30) + (t.max > 170 ? 3 : 0) + Math.min(10, Math.max(0, (t.maxG || 0) - 0.5) * 20);
  return Math.max(0, Math.min(100, Math.round(100 - pen)));
};
const tripScore = (t) => (t.score != null ? t.score : driveScore(t));
const scoreInfo = (n) => (n >= 85 ? ['Çok yumuşak', '#34C759'] : n >= 70 ? ['Dengeli', '#4FD1C5'] : n >= 50 ? ['Sert', '#FF9500'] : ['Çok sert', '#FF453A']);
const avgScore = (trips) => { const d = trips.reduce((a, t) => a + (t.dist || 0), 0); return d > 0 ? trips.reduce((a, t) => a + tripScore(t) * (t.dist || 0), 0) / d : null; };

// ---- GPX dışa aktarma ----
const gpxOf = (t) => {
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const r = t.route || [], cum = [0];
  for (let i = 1; i < r.length; i++) cum.push(cum[i - 1] + hav(r[i - 1], r[i]));
  const tot = cum[cum.length - 1] || 1, name = esc('ApexDrive ' + fmtDate(t.start));
  const pts = r.map((p, i) => `<trkpt lat="${p.latitude.toFixed(6)}" lon="${p.longitude.toFixed(6)}"><time>${new Date(t.start + (cum[i] / tot) * t.duration * 1000).toISOString()}</time></trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ApexDrive" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${name}</name><time>${new Date(t.start).toISOString()}</time></metadata>\n<trk><name>${name}</name><trkseg>\n${pts}\n</trkseg></trk>\n</gpx>\n`;
};
async function exportGpx(t) {
  try {
    const f = FileSystem.cacheDirectory + `apexdrive_${t.id}.gpx`;
    await FileSystem.writeAsStringAsync(f, gpxOf(t));
    await Sharing.shareAsync(f, { mimeType: 'application/gpx+xml', UTI: 'com.topografix.gpx', dialogTitle: 'GPX dışa aktar' });
  } catch { AlertX.alert('Dışa aktarılamadı', 'Tekrar dene.'); }
}

// ---- Başarımlar (rozetler) ----
const BKEY = '@apexdrive_badges', CARE = '@apexdrive_care';
const dayIdx = (ts) => { const d = new Date(ts); d.setHours(12, 0, 0, 0); return Math.round(d.getTime() / 864e5); };
const weekStart = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
const WEEK_TASKS = [['km', 'navigate', 'Bu hafta 100 km sür', 100], ['days', 'calendar', '3 farklı günde sür', 3], ['smooth', 'leaf', 'Yumuşak sürüş yap (5 km üstü, 85+ puan)', 1]];
function weekTasks(trips, start) {
  const ts = trips.filter((t) => t.start >= start && t.start < start + 7 * 864e5);
  const v = { km: ts.reduce((a, t) => a + (t.dist || 0), 0), days: new Set(ts.map((t) => dayIdx(t.start))).size, smooth: ts.some((t) => t.dist >= 5 && tripScore(t) >= 85) ? 1 : 0 };
  return WEEK_TASKS.map(([id, icon, title, goal]) => ({ id, icon, title, goal, cur: Math.min(v[id], goal), done: v[id] >= goal }));
}
function weekStats(trips) {
  let done = 0, full = 0;
  [...new Set(trips.map((t) => weekStart(t.start)))].forEach((w) => { const r = weekTasks(trips, w), n = r.filter((x) => x.done).length; done += n; if (n === r.length) full++; });
  return { done, full };
}
function computeBadges({ trips, cells, launches, regions }) {
  const wk = weekStats(trips);
  const km = trips.reduce((a, t) => a + (t.dist || 0), 0), n = trips.length;
  const longest = trips.reduce((a, t) => Math.max(a, t.dist || 0), 0);
  const smooth = trips.some((t) => t.dist >= 10 && tripScore(t) >= 90) ? 1 : 0;
  const night = trips.filter((t) => { const h = new Date(t.start).getHours(); return t.dist >= 10 && (h >= 22 || h < 5); }).length;
  const days = [...new Set(trips.map((t) => dayIdx(t.start)))].sort((a, b) => a - b);
  let streak = days.length ? 1 : 0, run = 1;
  for (let i = 1; i < days.length; i++) { run = days[i] - days[i - 1] === 1 ? run + 1 : 1; streak = Math.max(streak, run); }
  const prov = new Set(Object.keys(regions || {}).map((k) => k.split('|')[1]).filter(Boolean)).size;
  const nc = (cells || []).length, nl = (launches || []).length;
  return [
    ['trip1', 'play-circle', 'İlk Sürüş', 'İlk sürüşünü kaydet', n, 1],
    ['trip10', 'layers', 'Düzenli Sürücü', '10 sürüş kaydet', n, 10],
    ['trip50', 'albums', 'Yolların Kralı', '50 sürüş kaydet', n, 50],
    ['km100', 'navigate', 'Isınma Turu', 'Toplam 100 km sür', km, 100],
    ['km500', 'speedometer', 'Yol Arkadaşı', 'Toplam 500 km sür', km, 500],
    ['km1000', 'flag', 'Bin Kilometre', 'Toplam 1.000 km sür', km, 1000],
    ['km5000', 'trophy', 'Yol Efsanesi', 'Toplam 5.000 km sür', km, 5000],
    ['long100', 'map', 'Uzun Yol', 'Tek sürüşte 100 km yap', longest, 100],
    ['long300', 'compass', 'Büyük Yolculuk', 'Tek sürüşte 300 km yap', longest, 300],
    ['smooth', 'leaf', 'Yumuşak Sürücü', '10 km üstü bir sürüşte 90+ puan al', smooth, 1],
    ['night', 'moon', 'Gece Kuşu', 'Gece (22:00-05:00) 10 km üstü sürüş yap', night, 1],
    ['streak3', 'flame', 'Üç Gün Üst Üste', '3 gün art arda sürüş yap', streak, 3],
    ['streak7', 'flame', 'Haftalık Seri', '7 gün art arda sürüş yap', streak, 7],
    ['cells10', 'grid', 'Kaşif', 'Haritada 10 bölge keşfet', nc, 10],
    ['cells50', 'grid', 'Haritacı', 'Haritada 50 bölge keşfet', nc, 50],
    ['cells200', 'grid', 'Bölge Ustası', 'Haritada 200 bölge keşfet', nc, 200],
    ['prov3', 'location', 'Gezgin', '3 farklı ilde sür', prov, 3],
    ['prov10', 'earth', 'Türkiye Turu', '10 farklı ilde sür', prov, 10],
    ['launch', 'timer', 'Çıkış Hazır', 'Launch Control ile ilk ölçümünü yap', nl, 1],
    ['wk10', 'checkmark-done', 'Görev Avcısı', 'Haftalık görevlerden 10 tanesini tamamla', wk.done, 10],
    ['wkfull', 'ribbon', 'Tam Hafta', 'Bir haftanın tüm görevlerini tamamla', wk.full, 1],
    ['wkfull4', 'medal', 'Görev Ustası', '4 haftanın tüm görevlerini tamamla', wk.full, 4],
  ].map(([id, icon, title, desc, cur, goal]) => ({ id, icon, title, desc, cur: Math.min(cur, goal), goal, done: cur >= goal }));
}
// ---- Aylık sürüş özeti (paylaşılabilir kart) ----
const monthStats = (trips, y, m) => {
  const ts = trips.filter((t) => { const d = new Date(t.start); return d.getFullYear() === y && (m == null || d.getMonth() === m); });
  if (!ts.length) return null;
  return { n: ts.length, dist: ts.reduce((a, t) => a + t.dist, 0), time: ts.reduce((a, t) => a + t.duration, 0), longest: ts.reduce((a, t) => Math.max(a, t.dist), 0), days: new Set(ts.map((t) => dayIdx(t.start))).size, score: avgScore(ts) };
};
const MCell = ({ l, v }) => (
  <View style={{ width: '50%', alignItems: 'center', marginVertical: 8 }}>
    <Text style={{ color: '#FFFFFFAA', fontSize: 13 }}>{l}</Text>
    <Text style={{ color: '#fff', fontSize: 24, fontWeight: '800' }}>{v}</Text>
  </View>
);
function MonthlyScreen({ trips, name, car, onClose }) {
  const W = Dimensions.get('window').width - 40, now = new Date(), shot = useRef(null);
  const keysOf = (yr) => { const ym = (ts) => { const d = new Date(ts); return yr ? d.getFullYear() : d.getFullYear() * 12 + d.getMonth(); }; return [...new Set([ym(now), ...trips.map((t) => ym(t.start))])].sort((a, b) => b - a).slice(0, 6); };
  const [yearly, setYearly] = useState(false), keys = keysOf(yearly);
  const [sel, setSel] = useState(keys[0]), [bg, setBg] = useState(0), [photo, setPhoto] = useState(null);
  const pickBg = async () => { try { const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 }); if (!r.canceled) setPhoto(r.assets[0].uri); } catch {} };
  const y = yearly ? sel : Math.floor(sel / 12), m = yearly ? null : sel % 12, st = monthStats(trips, y, m), info = st && st.score != null ? scoreInfo(st.score) : null;
  const title = yearly ? `ApexDrive ${y}` : new Date(y, m, 1).toLocaleString('tr-TR', { month: 'long', year: 'numeric' });
  const share = async () => {
    try { const uri = await captureRef(shot, { format: 'png', quality: 1 }); await Sharing.shareAsync(uri, { mimeType: 'image/png' }); }
    catch { AlertX.alert('Paylaşılamadı', 'Görsel oluşturulamadı, tekrar dene.'); }
  };
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40, alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%' }}><Text style={s.title}>Özet</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <View style={{ flexDirection: 'row', gap: 10, width: '100%', marginBottom: 14 }}>
            <DropFilter label={yearly ? 'Yıllık' : 'Aylık'} options={[['Aylık', false], ['Yıllık', true]]} value={yearly} onPick={(v) => { setYearly(v); setSel(keysOf(v)[0]); }} />
            <DropFilter label={yearly ? String(sel) : new Date(Math.floor(sel / 12), sel % 12, 1).toLocaleString('tr-TR', { month: 'long', year: 'numeric' })} options={keys.map((k) => [yearly ? String(k) : new Date(Math.floor(k / 12), k % 12, 1).toLocaleString('tr-TR', { month: 'long', year: 'numeric' }), k])} value={sel} onPick={setSel} />
          </View>

          <View ref={shot} collapsable={false} style={{ width: W, height: W * 1.25, borderRadius: 24, overflow: 'hidden', backgroundColor: THEMES[bg], padding: 24, justifyContent: 'space-between' }}>
            {photo && <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
            {photo && <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0006' }]} />}
            <View>
              <Text style={{ color: '#FFFFFFAA', fontSize: 13, fontWeight: '700', letterSpacing: 1 }}>APEXDRIVE · {yearly ? 'YILLIK' : 'AYLIK'} ÖZET</Text>
              <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800', fontStyle: 'italic', marginTop: 4, textTransform: 'capitalize' }}>{title}</Text>
            </View>
            {st ? (
              <View style={{ alignItems: 'center' }}>
                <Text style={{ color: '#fff', fontSize: 72, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{st.dist < 100 ? st.dist.toFixed(1) : Math.round(st.dist)}</Text>
                <Text style={{ color: '#FFFFFFAA', fontSize: 16, marginTop: -6 }}>km</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', width: '100%', marginTop: 14 }}>
                  <MCell l="Sürüş" v={st.n} /><MCell l="Süre" v={fmtDur(st.time)} /><MCell l="En uzun" v={`${st.longest.toFixed(0)} km`} /><MCell l="Sürülen gün" v={st.days} />
                </View>
              </View>
            ) : <Text style={{ color: '#FFFFFFAA', fontSize: 18, textAlign: 'center' }}>{yearly ? 'Bu yıl' : 'Bu ay'} sürüş yok</Text>}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <View><Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{name}</Text>{!!car && <Text style={{ color: '#FFFFFFAA', fontSize: 13 }}>{car.brand} {car.model}</Text>}</View>
              {info && <View style={{ borderWidth: 2, borderColor: info[1], borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, alignItems: 'center' }}><Text style={{ color: info[1], fontWeight: '800', fontSize: 20 }}>{Math.round(st.score)}</Text><Text style={{ color: info[1], fontSize: 11 }}>{info[0]}</Text></View>}
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 12, alignSelf: 'flex-start', marginTop: 14 }}>
            {THEMES.map((c, i) => <TouchableOpacity key={c} onPress={() => { setBg(i); setPhoto(null); }} style={[s.dot, { backgroundColor: c, borderColor: !photo && bg === i ? C.accent : C.line }]} />)}
            <TouchableOpacity onPress={pickBg} style={[s.dot, { backgroundColor: C.card, borderColor: photo ? C.accent : C.line, alignItems: 'center', justifyContent: 'center' }]}><Ionicons name="image" size={20} color={C.text} /></TouchableOpacity>
          </View>
          <TouchableOpacity style={[s.btn, !st && { opacity: 0.4 }]} onPress={share} disabled={!st}><Text style={s.btnText}>Paylaş</Text></TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const IL_N = Object.fromEntries('adana:15,adiyaman:9,afyonkarahisar:18,agri:8,aksaray:7,amasya:7,ankara:25,antalya:19,ardahan:6,artvin:8,aydin:17,balikesir:20,bartin:4,batman:6,bayburt:3,bilecik:8,bingol:8,bitlis:7,bolu:9,burdur:11,bursa:17,canakkale:12,cankiri:12,corum:14,denizli:19,diyarbakir:17,duzce:8,edirne:9,elazig:11,erzincan:9,erzurum:20,eskisehir:14,gaziantep:9,giresun:16,gumushane:6,hakkari:4,hatay:15,igdir:4,isparta:13,istanbul:39,izmir:30,kahramanmaras:11,karabuk:6,karaman:6,kars:8,kastamonu:20,kayseri:16,kilis:4,kirikkale:9,kirklareli:8,kirsehir:7,kocaeli:12,konya:31,kutahya:13,malatya:13,manisa:17,mardin:10,mersin:13,mugla:13,mus:6,nevsehir:8,nigde:6,ordu:19,osmaniye:7,rize:12,sakarya:16,samsun:17,siirt:7,sinop:9,sivas:17,sanliurfa:13,sirnak:7,tekirdag:11,tokat:12,trabzon:18,tunceli:8,usak:6,van:13,yalova:6,yozgat:14,zonguldak:8'.split(',').map((x) => { const [k, n] = x.split(':'); return [k, +n]; }));
const ilKey = (x) => String(x || '').toLocaleLowerCase('tr').replace(/[âäçğıîöşüû]/g, (c) => ({ â: 'a', ä: 'a', ç: 'c', ğ: 'g', ı: 'i', î: 'i', ö: 'o', ş: 's', ü: 'u', û: 'u' }[c])).replace(/\s*(province|ili)$/, '').trim();
function ExploreScreen({ regions, onClose }) {
  const groups = placeGroups(regions, null).filter((g) => g.il).map((g) => {
    const n = g.items.filter((x) => x.name !== g.il).length, tot = g.iso === 'TR' ? IL_N[ilKey(g.il)] || (ilKey(g.il) === 'afyon' ? 18 : 0) : 0;
    return { il: g.il, n, tot, pct: tot ? Math.min(100, Math.round((n / tot) * 100)) : 0 };
  }).sort((a, b) => b.pct - a.pct || b.n - a.n || a.il.localeCompare(b.il, 'tr'));
  const trN = placeGroups(regions, null).filter((g) => g.il && g.iso === 'TR').length, trPct = Math.round((trN / 81) * 100);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Keşif</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <View style={[s.card, { flexBasis: undefined, marginBottom: 14 }]}>
            <Text style={s.itemSub}>Türkiye</Text>
            <Text style={s.cValue}>%{trPct}<Text style={s.cUnit}> · {trN} / 81 il</Text></Text>
            <View style={[s.rbar, { marginTop: 10 }]}><View style={[s.rfill, { width: `${trPct}%` }]} /></View>
          </View>
          {groups.length === 0 && <Text style={s.hint}>Sürüş yaptıkça ya da haritada gezindikçe keşfettiğin yerler burada görünür.</Text>}
          {groups.map((g) => (
            <View key={g.il} style={s.item}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.itemTitle}>{g.il}</Text><Text style={s.itemSub}>{g.tot ? `${g.n} / ${g.tot} ilçe · %${g.pct}` : `${g.n} yer`}</Text></View>
              {g.tot > 0 && <View style={[s.rbar, { marginTop: 8 }]}><View style={[s.rfill, { width: `${g.pct}%` }]} /></View>}
            </View>
          ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
function AchvScreen({ badges, got, trips, onClose }) {
  const [tab, setTab] = useState('ach'), n = badges.filter((b) => got[b.id] || b.done).length;
  const start = weekStart(Date.now()), tasks = weekTasks(trips, start), st = weekStats(trips), left = Math.max(1, Math.ceil((start + 7 * 864e5 - Date.now()) / 864e5));
  const row = (b, ok, col, sub, bar, key) => (
    <View key={key} style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 14 }]}>
      <View style={[s.pAv, { width: 52, height: 52, borderRadius: 26, marginVertical: 0, borderColor: ok ? col : C.line }]}><Ionicons name={b.icon} size={26} color={ok ? col : C.dim} /></View>
      <View style={{ flex: 1 }}>
        <Text style={s.itemTitle}>{b.title}</Text>
        {!!sub && <Text style={s.itemSub}>{sub}</Text>}
        {bar && !ok && <View style={[s.rbar, { marginTop: 8 }]}><View style={[s.rfill, { width: `${Math.min(100, (b.cur / b.goal) * 100)}%` }]} /></View>}
      </View>
      {ok ? <Ionicons name="checkmark-circle" size={24} color="#34C759" /> : <Text style={s.itemSub}>{Math.floor(b.cur)}/{b.goal}</Text>}
    </View>
  );
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>{tab === 'ach' ? 'Başarımlar' : 'Haftalık Görevler'}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.line, marginBottom: 14 }}>
            {[['ach', 'trophy-outline'], ['week', 'checkbox-outline']].map(([k, ic]) => (
              <TouchableOpacity key={k} onPress={() => setTab(k)} style={{ flex: 1, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 2, marginBottom: -1, borderBottomColor: tab === k ? C.accent : 'transparent' }}>
                <Ionicons name={ic} size={22} color={tab === k ? C.accent : C.dim} />
              </TouchableOpacity>
            ))}
          </View>
          {tab === 'ach' && (<>
            <Text style={[s.itemSub, { marginBottom: 14 }]}>{n} / {badges.length} rozet kazandın</Text>
            {badges.map((b) => { const ok = !!got[b.id] || b.done; return row(b, ok, '#FFD60A', b.desc, true, b.id); })}
          </>)}
          {tab === 'week' && (<>
            <Grid>
              <Card icon="checkmark-done" color="#34C759" label="Tamamlanan görev" value={st.done} />
              <Card icon="ribbon" color="#FFD60A" label="Tam hafta" value={st.full} />
            </Grid>
            <Text style={[s.itemSub, { marginVertical: 14 }]}>Hafta pazartesi başlar · {left} gün kaldı</Text>
            {tasks.map((b) => row(b, b.done, '#34C759', '', true, b.id))}
          </>)}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// ---- Bakım takibi ve yakıt / maliyet kaydı (araç başına, telefonda saklanır) ----
const EXP_CATS = ['Otopark', 'Yıkama', 'Lastik', 'Otoyol', 'Ceza', 'Diğer'];
const EXP_COL = { Otopark: '#4FA3FF', Yıkama: '#4FD1C5', Lastik: '#B8C4D0', Otoyol: '#FF9500', Ceza: '#FF453A', Diğer: '#9A9AA3' };
const MAINT_TPL = [
  ['Yağ değişimi', 10000, 12, 'motor'], ['Yağ filtresi', 10000, 12, 'motor'], ['Hava filtresi', 20000, 12, 'motor'], ['Yakıt filtresi', 30000, 24, 'motor'], ['Buji', 40000, 48, 'motor'], ['Triger seti', 90000, 60, 'motor'],
  ['Lastik değişimi', 40000, 48, 'lastik'], ['Lastik rotasyonu', 10000, 6, 'lastik'], ['Rot-balans', 20000, 12, 'lastik'], ['Mevsimlik lastik değişimi', 0, 6, 'lastik'],
  ['Ön balata', 30000, 0, 'fren'], ['Arka balata', 40000, 0, 'fren'], ['Fren diski', 60000, 0, 'fren'], ['Fren hidroliği', 0, 24, 'fren'],
  ['Akü', 0, 48, 'elektrik'], ['Far ampulü', 0, 0, 'elektrik'],
  ['Amortisör', 80000, 0, 'susp'], ['Yay', 0, 0, 'susp'], ['Rotil / burç', 60000, 0, 'susp'], ['Düzen ayarı', 20000, 12, 'susp'],
  ['Şanzıman yağı', 60000, 48, 'sanziman'], ['Debriyaj seti', 100000, 0, 'sanziman'],
  ['Klima gazı', 0, 24, 'klima'], ['Polen filtresi', 15000, 12, 'klima'], ['Antifriz', 0, 24, 'klima'], ['Radyatör bakımı', 0, 0, 'klima'],
  ['Periyodik bakım', 15000, 12, 'servis'], ['Genel kontrol', 0, 12, 'servis'],
];
const toNum = (x) => { const v = parseFloat(String(x).replace(',', '.')); return isFinite(v) ? v : null; };
const monthsLater = (ts, m) => { const x = new Date(ts); x.setMonth(x.getMonth() + m); return x; };
const fmtMoney = (x) => `${Math.round(x || 0).toLocaleString('tr-TR')} ₺`;
const planOf = (m) => (m.plan != null ? m.plan : m.ldate > Date.now() ? m.ldate : null); // ileri tarihli iş: planlandı
const mStatus = (m, odo) => {
  const pl = planOf(m);
  if (pl != null) { const dl = Math.ceil((pl - Date.now()) / 864e5); return { kmLeft: null, daysLeft: dl, plan: true, col: dl < 0 ? '#FF453A' : dl <= 7 ? C.warn : '#4FA3FF' }; }
  const kmLeft = m.ikm > 0 && m.lkm != null && odo != null ? m.lkm + m.ikm - odo : null;
  const daysLeft = m.imo > 0 ? Math.round((monthsLater(m.ldate, m.imo).getTime() - Date.now()) / 864e5) : null;
  const bad = (kmLeft != null && kmLeft <= 0) || (daysLeft != null && daysLeft <= 0);
  const soon = (kmLeft != null && kmLeft <= 1000) || (daysLeft != null && daysLeft <= 30);
  return { kmLeft, daysLeft, col: bad ? '#FF453A' : soon ? C.warn : '#34C759' };
};
// ---- Fiş okuma (telefonda, internetsiz) ----
const PRICE = /(\d{1,3}(?:\.\d{3})+|\d+)\s?[.,]\s?(\d{2})\s*(?:TL|₺)?\s*\*?$/i;
const priceOf = (x) => { const m = PRICE.exec(x); return m ? +`${m[1].replace(/\./g, '')}.${m[2]}` : null; };
function parseReceipt(blocks) {
  // aynı hizadaki parçalar (ürün adı solda, fiyatı sağda) tek satır yapılır
  const rows = [];
  blocks.flatMap((b) => b.lines).filter((l) => l.frame).map((l) => ({ t: l.text, x: l.frame.left, y: l.frame.top + l.frame.height / 2, h: l.frame.height }))
    .sort((a, b) => a.y - b.y).forEach((l) => {
      const r = rows[rows.length - 1];
      if (r && Math.abs(l.y - r.y) < l.h * 0.6) r.p.push(l); else rows.push({ y: l.y, p: [l] });
    });
  const lines = rows.map((r) => r.p.sort((a, b) => a.x - b.x).map((p) => p.t).join(' ').trim());
  const up = lines.map((l) => l.toLocaleUpperCase('tr'));
  const all = up.join('\n');
  const date = /\b(\d{2})[./-](\d{2})[./-](20\d{2})\b/.exec(all);
  const liters = /(\d{1,3}[.,]\d{1,3})\s*(?:LT|L[İI]TRE|L)(?![A-ZÇĞİÖŞÜ])/.exec(all);
  const isTotal = (l) => /TOPLAM|TUTAR/.test(l) && !/TOPKDV|TOPLAM KDV|KDV TOPLAM|ARA ?TOPLAM/.test(l);
  const totals = lines.filter((_, i) => isTotal(up[i])).map(priceOf).filter((x) => x != null);
  const end = up.findIndex((l) => /TOPLAM|TOPKDV/.test(l));
  const items = lines.slice(0, end < 0 ? lines.length : end)
    .filter((l, i) => priceOf(l) != null && !/KDV|TAR[İI]H|SAAT|F[İI][ŞS]|NAK[İI]T|KRED[İI]|KART|PARA ÜSTÜ|TUTAR|(?:LT|L|AD|ADET)\s*[X×*]\s*\d/.test(up[i]))
    .map((l) => ({ n: l.replace(PRICE, '').replace(/%\s?\d+/g, '').replace(/\*/g, '').trim(), a: priceOf(l) }))
    .filter((x) => /[A-Za-zÇĞİÖŞÜçğıöşü]{2}/.test(x.n));
  const cat = /OTOPARK/.test(all) ? 'Otopark' : /YIKAMA/.test(all) ? 'Yıkama' : /LAST[İI]K/.test(all) ? 'Lastik' : /OTOYOL|HGS|OGS|KÖPRÜ/.test(all) ? 'Otoyol' : /CEZA/.test(all) ? 'Ceza' : 'Diğer';
  return {
    date: date ? `${date[1]}.${date[2]}.${date[3]}` : '', total: totals.length ? String(Math.max(...totals)) : '',
    liters: liters ? liters[1].replace(',', '.') : '', shop: lines.find((l) => /[A-Za-zÇĞİÖŞÜçğıöşü]{3}/.test(l)) || '', cat, items,
  };
}
const itemsText = (items) => (items || []).map((x) => (x.a != null ? `${x.n} ${x.a.toFixed(2).replace('.', ',')}` : x.n)).join('\n');
const textItems = (t) => String(t || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const a = priceOf(l); return a == null ? { n: l } : { n: l.replace(PRICE, '').trim(), a }; });
function CareScreen({ vehicle, vid, driven, odoNow, all, onSave, tab, onClose }) {
  const [form, setForm] = useState(null), [view, setView] = useState(null), kb = useKbd();
  const d = (all && all[vid]) || { odo: null, maint: [], fuel: [] };
  const save = (nd) => onSave(vid, nd);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const addPhoto = async (e) => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsMultipleSelection: true, selectionLimit: 5 });
      if (r.canceled) return;
      const added = [];
      for (const a of r.assets) { const to = FileSystem.documentDirectory + `care_${Date.now()}_${added.length}.jpg`; await FileSystem.copyAsync({ from: a.uri, to }); added.push(to); }
      save({ ...d, exp: (d.exp || []).map((x) => (x.id === e.id ? { ...x, photos: [...(x.photos || []), ...added] } : x)) });
    } catch { AlertX.alert('Fotoğraf eklenemedi', 'Galeri iznini kontrol et.'); }
  };
  const delPhoto = (e, u) => { save({ ...d, exp: (d.exp || []).map((x) => (x.id === e.id ? { ...x, photos: (x.photos || []).filter((p) => p !== u) } : x)) }); FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {}); };
  const scan = async (camera) => {
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return AlertX.alert('Kamera izni gerekli', 'Telefon ayarlarından kamera iznini aç.');
      const r = await ImagePicker[camera ? 'launchCameraAsync' : 'launchImageLibraryAsync']({ mediaTypes: ['images'], quality: 1 });
      if (r.canceled) return;
      const x = parseReceipt((await TextRecognition.recognize(r.assets[0].uri)).blocks);
      setForm((f) => f && (f.t === 'fuel'
        ? { ...f, liters: x.liters || f.liters, price: x.total || f.price, date: x.date || f.date, items: itemsText(x.items) }
        : { ...f, amount: x.total || f.amount, date: x.date || f.date, cat: x.cat, note: x.shop.slice(0, 80), items: itemsText(x.items) }));
      AlertX.alert('Fiş okundu', 'Kaydetmeden önce bilgileri kontrol et. Boş kalanları elle doldur.');
    } catch { AlertX.alert('Fiş okunamadı', 'Fişi düz ve net çekip tekrar dene.'); }
  };
  const askScan = () => AlertX.alert('Fiş tara', 'Fişi düz ve net çek.', [{ text: 'Kamera', onPress: () => scan(true) }, { text: 'Galeri', onPress: () => scan(false) }, { text: 'Vazgeç', style: 'cancel' }]);
  const submit = () => {
    const f = form;
    if (f.t === 'exp') {
      const amount = toNum(f.amount), ld = f.date ? parseDate(f.date) : new Date();
      if (!amount || amount <= 0) return AlertX.alert('Eksik bilgi', 'Tutarı yaz.');
      if (!ld) return AlertX.alert('Geçersiz tarih', 'Tarihi GG.AA.YYYY olarak yaz.');
      if (f.date) ld.setHours(12, 0, 0, 0);
      const rec = { id: f.id || 'e' + Date.now(), t: ld.getTime(), cat: f.cat, amount, note: f.note.trim(), items: textItems(f.items) };
      save({ ...d, exp: f.id ? (d.exp || []).map((x) => (x.id === f.id ? { ...x, ...rec } : x)) : [...(d.exp || []), rec] });
    } else if (f.t === 'cfg') {
      const x = toNum(f.v);
      if (x != null && x <= 0) return AlertX.alert('Geçersiz değer', 'Değer sıfırdan büyük olmalı.');
      const ref = { cons: dflt && dflt.cons, tank: dflt && dflt.tank, price: autoP }[f.k];
      save({ ...d, cfg: { ...(d.cfg || {}), [f.k]: x == null || x === ref ? null : x } });
    } else {
      const liters = toNum(f.liters), price = toNum(f.price) || 0, ld = f.date ? parseDate(f.date) : new Date();
      if (!ld) return AlertX.alert('Geçersiz tarih', 'Tarihi GG.AA.YYYY olarak yaz.');
      const past = !!f.date && f.date !== fmtOut(new Date()), km = toNum(f.km) ?? (past ? null : odoNow); // eski fişe bugünkü km yazılmaz
      if (past) ld.setHours(12, 0, 0, 0);
      if (!liters || liters <= 0) return AlertX.alert('Eksik bilgi', 'Kaç litre aldığını yaz.');
      save({ ...d, fuel: [...d.fuel, { id: 'f' + Date.now(), t: past ? ld.getTime() : Date.now(), liters, price, km, full: !!f.full, items: textItems(f.items) }] });
    }
    setForm(null);
  };
  const del = (kind, id) => AlertX.alert('Kayıt silinsin mi?', 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => { ((d[kind].find((x) => x.id === id) || {}).photos || []).forEach((u) => FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {})); save({ ...d, [kind]: d[kind].filter((x) => x.id !== id) }); } }]);
  const fuel = [...d.fuel].sort((a, b) => a.t - b.t);
  const totalCost = fuel.reduce((a, f) => a + f.price, 0), totalL = fuel.reduce((a, f) => a + f.liters, 0);
  const fulls = fuel.filter((f) => f.full && f.km != null);
  let cons = null, cpk = null;
  if (fulls.length >= 2) {
    const first = fulls[0], last = fulls[fulls.length - 1], seg = fuel.filter((f) => f.t > first.t && f.t <= last.t), dist = last.km - first.km;
    if (dist > 0) { cons = (seg.reduce((a, f) => a + f.liters, 0) / dist) * 100; cpk = seg.reduce((a, f) => a + f.price, 0) / dist; }
  }
  const expGroups = (() => { const g = {}; (d.exp || []).forEach((e) => { const x = new Date(e.t), k = x.getFullYear() * 12 + x.getMonth(); (g[k] = g[k] || []).push(e); }); return Object.keys(g).map(Number).sort((a, b) => b - a).map((k) => [k, new Date(Math.floor(k / 12), k % 12, 1).toLocaleString('tr-TR', { month: 'long', year: 'numeric' }), g[k].reduce((a, e) => a + e.amount, 0), g[k].sort((a, b) => b.t - a.t)]); })();
  const dflt = fuelDefaults(vehicle), cfg = d.cfg || {}, consSet = cfg.cons ?? (dflt ? dflt.cons : null), tankSet = cfg.tank ?? (dflt ? dflt.tank : null);
  const lastF = [...fuel].reverse().find((f) => f.liters > 0 && f.price > 0), autoP = lastF ? Math.round((lastF.price / lastF.liters) * 100) / 100 : null, priceSet = cfg.price ?? autoP;
  const consUsed = cons ?? consSet, kmCost = cpk ?? (consUsed != null && priceSet ? (consUsed / 100) * priceSet : null), estCost = consUsed != null && priceSet ? ((driven * consUsed) / 100) * priceSet : null;
  if (all === null) return <Modal visible animationType="slide" onRequestClose={onClose}><SafeAreaView style={s.root}><View style={s.center}><ActivityIndicator color={C.accent} /></View></SafeAreaView></Modal>;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 110 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>{{ fuel: 'Yakıt / Şarj', exp: 'Masraflar' }[tab]}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>{vehicle ? `${vehicle.brand} ${vehicle.model}` : ''}</Text>
          {tab === 'fuel' && (
            <View style={{ marginTop: 14 }}>
              <Grid>
                <Card icon="cash" color="#34C759" label="Toplam harcama" value={fmtMoney(totalCost)} />
                <Card icon="water" color={C.accent} label="Toplam yakıt" value={totalL.toFixed(0)} unit="L" />
                <Card onPress={() => setForm({ t: 'cfg', k: 'cons', v: consSet != null ? String(consSet) : '' })} icon="speedometer" color={C.warn} label={cons != null ? 'Ort. tüketim' : 'Ort. tüketim (tahmini)'} value={consUsed != null ? consUsed.toFixed(1) : '—'} unit="L/100 km" />
                <Card icon="navigate" color="#BF5AF2" label="Maliyet" value={kmCost != null ? kmCost.toFixed(2) : '—'} unit="₺/km" />
                <Card onPress={() => setForm({ t: 'cfg', k: 'price', v: priceSet != null ? String(priceSet) : '' })} icon="calculator-outline" color="#34C759" label={`Tahmini maliyet · ${driven.toFixed(0)} km`} value={estCost != null ? fmtMoney(estCost) : '—'} />
                <Card onPress={() => setForm({ t: 'cfg', k: 'tank', v: tankSet != null ? String(tankSet) : '' })} icon="color-fill-outline" color={C.accent} label="Depo hacmi" value={tankSet != null ? String(tankSet) : '—'} unit="L" />
              </Grid>
              {cons == null && <Text style={[s.hint, { textAlign: 'left' }]}>Tüketim, dolu depo kaydın olana kadar model ortalamasıdır. Kartına dokunup düzeltebilirsin.</Text>}
              {priceSet == null ? <Text style={[s.hint, { textAlign: 'left' }]}>Tahmini maliyet için maliyet kartına dokunup litre fiyatını gir.</Text> : cfg.price == null ? <Text style={[s.hint, { textAlign: 'left' }]}>Litre fiyatı son yakıt kaydından alındı ({priceSet} ₺/L).</Text> : null}
              <Text style={s.sec}>Kayıtlar</Text>
              {fuel.length === 0 && <Text style={s.hint}>Henüz yakıt kaydı yok.</Text>}
              {[...fuel].reverse().map((f) => (
                <View key={f.id} style={[s.item, { flexDirection: 'row', alignItems: 'center' }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.itemTitle}>{f.liters.toFixed(1)} L · {fmtMoney(f.price)}</Text>
                    <Text style={s.itemSub}>{fmtDate(f.t)}{f.km != null ? ` · ${Math.round(f.km).toLocaleString('tr-TR')} km` : ''}{f.full ? ' · dolu depo' : ''}</Text>
                    {!!f.items?.length && <Text style={s.itemSub}>{itemsText(f.items)}</Text>}
                  </View>
                  <TouchableOpacity onPress={() => del('fuel', f.id)} style={{ padding: 8 }}><Ionicons name="trash-outline" size={20} color={C.dim} /></TouchableOpacity>
                </View>
              ))}
            </View>
          )}
          {tab === 'exp' && (
            <View style={{ marginTop: 14 }}>
              {(d.exp || []).length === 0 && <Text style={s.hint}>Henüz masraf eklemedin.</Text>}
              {expGroups.map(([k, label, total, items]) => (
                <View key={k}>
                  <Text style={s.sec}>{label} · {fmtMoney(total)}</Text>
                  {items.map((e) => (
                    <View key={e.id} style={[s.item, { borderLeftWidth: 4, borderLeftColor: EXP_COL[e.cat] || C.dim }]}>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <View style={{ flex: 1 }}>
                          <Text style={s.itemTitle}>{e.cat} · {fmtMoney(e.amount)}</Text>
                          <Text style={s.itemSub}>{fmtOut(new Date(e.t))}{e.note ? ` · ${e.note}` : ''}</Text>
                          {!!e.items?.length && <Text style={s.itemSub}>{itemsText(e.items)}</Text>}
                        </View>
                        <TouchableOpacity onPress={() => setForm({ t: 'exp', id: e.id, cat: e.cat, amount: String(e.amount), note: e.note || '', date: fmtOut(new Date(e.t)), items: itemsText(e.items) })} style={{ padding: 8 }}><Ionicons name="create-outline" size={20} color={C.dim} /></TouchableOpacity>
                        <TouchableOpacity onPress={() => del('exp', e.id)} style={{ padding: 8 }}><Ionicons name="trash-outline" size={20} color={C.dim} /></TouchableOpacity>
                      </View>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                        <TouchableOpacity style={s.fpill} onPress={() => addPhoto(e)}><Ionicons name="camera-outline" size={16} color={C.text} /><Text style={s.navText}>Fiş</Text></TouchableOpacity>
                      </View>
                      {(e.photos || []).length > 0 && (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                          {e.photos.map((u, i) => <TouchableOpacity key={u} onPress={() => setView({ id: e.id, i })}><Image source={{ uri: u }} style={{ width: 54, height: 54, borderRadius: 10 }} /></TouchableOpacity>)}
                        </View>
                      )}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          )}
        </ScrollView>
        {view && (() => { const vm = (d.exp || []).find((x) => x.id === view.id); return vm ? <Gallery items={(vm.photos || []).map((u) => ({ key: u, uri: u }))} start={view.i} onClose={() => setView(null)} onDelete={(u) => AlertX.alert('Silinsin mi?', 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => delPhoto(vm, u) }])} /> : null; })()}
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 24, alignItems: 'center' }}>
          <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.accent, borderRadius: 30, paddingVertical: 14, paddingHorizontal: 26, elevation: 6 }} onPress={() => setForm(tab === 'fuel' ? { t: 'fuel', liters: '', price: '', km: '', full: true } : { t: 'exp', cat: EXP_CATS[0], amount: '', note: '', date: '' })}>
            <Ionicons name="add" size={22} color="#06101F" /><Text style={s.btnText}>{{ fuel: 'Yakıt ekle', exp: 'Masraf ekle' }[tab]}</Text>
          </TouchableOpacity>
        </View>
        {form && (
          <Modal visible transparent animationType="slide" onRequestClose={() => setForm(null)}>
            <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end', paddingBottom: kb }}>
              <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '90%' }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>{form.t === 'cfg' ? { cons: 'Ortalama tüketim', tank: 'Depo hacmi', price: 'Litre fiyatı' }[form.k] : form.t === 'exp' ? (form.id ? 'Masrafı düzenle' : 'Masraf ekle') : 'Yakıt ekle'}</Text><TouchableOpacity onPress={() => setForm(null)}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
                <ScrollView keyboardShouldPersistTaps="handled">
                  {form.t !== 'cfg' && <TouchableOpacity style={[s.fpill, { alignSelf: 'flex-start', marginBottom: 10 }]} onPress={askScan}><Ionicons name="scan-outline" size={16} color={C.text} /><Text style={s.navText}>Fiş tara</Text></TouchableOpacity>}
                  {form.t === 'exp' && (
                    <View>
                      <View style={{ flexDirection: 'row' }}><DropFilter label={form.cat} options={EXP_CATS.map((c) => [c, c])} value={form.cat} onPick={(v) => set('cat', v)} /></View>
                      <TextInput style={[s.input, { marginTop: 12 }]} value={form.amount} onChangeText={(v) => set('amount', v)} placeholder="Tutar (₺)" placeholderTextColor={C.dim} keyboardType="decimal-pad" />
                      <TextInput style={[s.input, { marginTop: 10 }]} value={form.note} onChangeText={(v) => set('note', v)} placeholder="Not (isteğe bağlı)" placeholderTextColor={C.dim} maxLength={80} />
                      <TextInput style={[s.input, { marginTop: 10 }]} value={form.date} onChangeText={(v) => set('date', fmtD(v))} placeholder="Tarih (GG.AA.YYYY, boşsa bugün)" placeholderTextColor={C.dim} keyboardType="number-pad" maxLength={10} />
                    </View>
                  )}
                  {form.t === 'cfg' && <TextInput style={[s.input, { marginTop: 4 }]} value={form.v} onChangeText={(v) => set('v', v)} placeholder={{ cons: 'L/100 km', tank: 'Litre', price: '₺ / litre' }[form.k]} placeholderTextColor={C.dim} keyboardType="decimal-pad" autoFocus />}
                  {form.t === 'fuel' && (
                    <View>
                      <TextInput style={[s.input, { marginTop: 4 }]} value={form.liters} onChangeText={(v) => set('liters', v)} placeholder="Litre" placeholderTextColor={C.dim} keyboardType="decimal-pad" />
                      <TextInput style={[s.input, { marginTop: 10 }]} value={form.price} onChangeText={(v) => set('price', v)} placeholder="Toplam tutar (₺)" placeholderTextColor={C.dim} keyboardType="decimal-pad" />
                      <TextInput style={[s.input, { marginTop: 10 }]} value={form.km} onChangeText={(v) => set('km', v.replace(/\D/g, ''))} placeholder={`Kilometre (boşsa ${odoNow != null ? Math.round(odoNow) : '—'})`} placeholderTextColor={C.dim} keyboardType="number-pad" />
                      <TextInput style={[s.input, { marginTop: 10 }]} value={form.date || ''} onChangeText={(v) => set('date', fmtD(v))} placeholder="Tarih (GG.AA.YYYY, boşsa bugün)" placeholderTextColor={C.dim} keyboardType="number-pad" maxLength={10} />
                      <Chips opts={[['Dolu depo', true], ['Kısmi', false]]} val={form.full} onPick={(v) => set('full', v)} />
                    </View>
                  )}
                  {form.t !== 'cfg' && !!form.items && <TextInput style={[s.input, { marginTop: 10 }]} value={form.items} onChangeText={(v) => set('items', v)} placeholder="Alınanlar" placeholderTextColor={C.dim} multiline />}
                  <TouchableOpacity style={s.btn} onPress={submit}><Text style={s.btnText}>Kaydet</Text></TouchableOpacity>
                </ScrollView>
              </View>
            </View>
          </Modal>
        )}
      </SafeAreaView>
    </Modal>
  );
}

function LoginScreen({ onDone }) {
  const [mode, setMode] = useState('in'), [mail, setMail] = useState(''), [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [busy, setBusy] = useState(false);
  const up = mode === 'up';
  const submit = async () => {
    const e = mail.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return AlertX.alert('Geçersiz e-posta', 'E-posta adresini kontrol et.');
    if (pw.length < 8) return AlertX.alert('Şifre kısa', 'Şifre en az 8 karakter olmalı.');
    if (up && pw !== pw2) return AlertX.alert('Şifreler uyuşmuyor', 'İki şifreyi aynı yaz.');
    setBusy(true); const r = await (up ? signUp(e, pw) : signIn(e, pw)); setBusy(false);
    if (r.user) return onDone();
    const m = {
      bad: ['Giriş yapılamadı', 'E-posta ya da şifre hatalı.'],
      exists: ['Bu e-posta zaten kayıtlı', '"Giriş yap" sekmesinden şifrenle gir.'],
      weak: ['Şifre çok zayıf', 'Harf ve rakam karışık, daha uzun bir şifre dene.'],
      wait: ['Biraz bekle', 'Çok sık denedin. Bir dakika sonra tekrar dene.'],
      confirm: ['E-posta doğrulaması açık', 'Sunucuda e-posta doğrulaması açık olduğu için giriş tamamlanamadı. Bu ayarın kapatılması gerekiyor.'],
    }[r.error] || ['Bağlanılamadı', 'İnternetini kontrol edip tekrar dene.'];
    AlertX.alert(m[0], m[1]);
  };
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 40 }} keyboardShouldPersistTaps="handled">
      <Image source={require('./icon.png')} style={s.logo} />
      <Text style={s.title}>{up ? 'Hesap oluştur' : 'Giriş yap'}</Text>
      <Chips opts={[['Giriş yap', 'in'], ['Hesap oluştur', 'up']]} val={mode} onPick={(v) => { setMode(v); setPw2(''); }} />
      <Text style={[s.itemSub, { marginTop: 14 }]}>E-postan başkalarına gösterilmez. Daha önce ApexDrive kullandıysan hesabın aynı kullanıcı adınla bağlanır.</Text>
      <TextInput style={s.input} value={mail} onChangeText={setMail} placeholder="e-posta" placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" textContentType="emailAddress" />
      <TextInput style={s.input} value={pw} onChangeText={setPw} placeholder="şifre (en az 8 karakter)" placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false} secureTextEntry textContentType={up ? 'newPassword' : 'password'} />
      {up && <TextInput style={s.input} value={pw2} onChangeText={setPw2} placeholder="şifre (tekrar)" placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false} secureTextEntry textContentType="newPassword" />}
      {up && <Text style={s.hint}>Şifre sıfırlama şu an yok, şifreni unutma.</Text>}
      <TouchableOpacity style={s.btn} onPress={submit} disabled={busy}><Text style={s.btnText}>{busy ? 'Bekleyin...' : up ? 'Hesap oluştur' : 'Giriş yap'}</Text></TouchableOpacity>
    </ScrollView>
  );
}

function Welcome({ existing, onDone }) {
  const [step, setStep] = useState(existing ? 1 : 0);
  const [name, setName] = useState('');
  const [vt, setVt] = useState('car');
  const [car, setCar] = useState({ brand: '', model: '', year: '' });
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);
  const map = vt === 'moto' ? MOTO_MAP : CAR_MAP;
  const next = () => {
    if (!/^[a-z0-9_.]{3,20}$/.test(name.trim().toLowerCase())) return AlertX.alert('Geçersiz kullanıcı adı', '3-20 karakter olmalı; harf, rakam, _ ve . kullanabilirsin.');
    setStep(1);
  };
  const go = async () => {
    if (!car.brand || !car.model || !car.year) return AlertX.alert('Eksik bilgi', 'Marka, model ve yılı seç.');
    const c = { brand: car.brand, model: car.model, year: +car.year, vtype: vt, gen: car.gen || '' };
    if (existing) return onDone({ ...existing, car: c });
    const u = name.trim().toLowerCase();
    setBusy(true);
    const res = await register(u, c);
    setBusy(false);
    if (res === 'taken') { setStep(0); return AlertX.alert('Bu kullanıcı adı alınmış', 'Başka bir tane dene.'); }
    if (res !== 'ok') return AlertX.alert('Bağlanılamadı', 'İnternet bağlantını kontrol edip tekrar dene.');
    onDone({ username: u, car: c, linked: true });
  };
  const Field = ({ label, value, onPress, off }) => (
    <TouchableOpacity style={[s.input, off && { opacity: 0.4 }]} onPress={off ? undefined : onPress}>
      <Text style={{ color: value ? C.text : C.dim, fontSize: 17 }}>{value || label}</Text>
    </TouchableOpacity>
  );
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 40 }} keyboardShouldPersistTaps="handled">
      <Image source={require('./icon.png')} style={s.logo} />
      {step === 0 && (
        <View>
          <Text style={s.title}>ApexDrive'a hoş geldin</Text>
          <Text style={s.itemSub}>Önce bir kullanıcı adı seç.</Text>
          <TextInput style={s.input} value={name} onChangeText={setName} placeholder="kullanıcı adı" placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false} maxLength={20} />
          <TouchableOpacity style={s.btn} onPress={next}><Text style={s.btnText}>Devam</Text></TouchableOpacity>
        </View>
      )}
      {step === 1 && (
        <View>
          <Text style={s.title}>Ne sürüyorsun?</Text>
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
            {[['car', 'Araba'], ['moto', 'Motor']].map(([k, l]) => (
              <TouchableOpacity key={k} style={[s.card, { alignItems: 'center', paddingVertical: 32 }, vt === k && { borderWidth: 2, borderColor: C.accent }]} onPress={() => { setVt(k); setCar({ brand: '', model: '', year: car.year }); setStep(2); }}>
                {k === 'moto' ? <MaterialCommunityIcons name="motorbike" size={52} color={C.accent} /> : <Ionicons name="car-sport" size={52} color={C.accent} />}
                <Text style={[s.itemTitle, { marginTop: 10 }]}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}
      {step === 2 && (
        <View>
          <Text style={s.title}>{vt === 'moto' ? 'Motorunu seç' : 'Aracını seç'}</Text>
          <Field label="Marka" value={car.brand} onPress={() => setPick('brand')} />
          <Field label="Model" value={car.model} off={!car.brand} onPress={() => setPick('model')} />
          <Field label="Yıl" value={car.year} onPress={() => setPick('year')} />
          {genList(car.brand, car.model).length > 0 && <Field label="Nesil (isteğe bağlı)" value={car.gen} onPress={() => setPick('gen')} />}
          <TouchableOpacity style={s.btn} onPress={go} disabled={busy}><Text style={s.btnText}>{busy ? 'Kontrol ediliyor...' : 'Başla'}</Text></TouchableOpacity>
          <TouchableOpacity onPress={() => setStep(1)}><Text style={{ color: C.accent, textAlign: 'center', padding: 14 }}>Geri</Text></TouchableOpacity>
        </View>
      )}
      {pick && (
        <Picker
          title={{ brand: 'Marka', model: 'Model', year: 'Yıl', gen: 'Nesil' }[pick]}
          options={pick === 'brand' ? Object.keys(map).sort((a, b) => a.localeCompare(b, 'tr')) : pick === 'model' ? map[car.brand] || [] : pick === 'gen' ? genList(car.brand, car.model).map(genText) : YEARS}
          onClose={() => setPick(null)}
          onPick={(v) => { setCar(nextCar(car, pick, v)); setPick(null); }}
        />
      )}
    </ScrollView>
  );
}

// ---- Bölge (altıgen) hesabı ----
const EMPTY = [];
const hexKey = (lat, lon) => {
  const x = 6378137 * lon * Math.PI / 180, y = 6378137 * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const q = (Math.sqrt(3) / 3 * x - y / 3) / 500, r = (2 / 3 * y) / 500;
  let rx = Math.round(q), ry = Math.round(-q - r), rz = Math.round(r);
  const dx = Math.abs(rx - q), dy = Math.abs(ry + q + r), dz = Math.abs(rz - r);
  if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
  return rx + ':' + rz;
};
const cellsOf = (routes) => { const st = new Set(); routes.forEach((rt) => rt.forEach((p) => st.add(hexKey(p.latitude, p.longitude)))); return [...st]; };

const BUCKETS = [['<50', '#4FD1C5', 0, 50], ['50-90', '#34C759', 50, 90], ['90-120', '#FF9500', 90, 120], ['120+', '#FF453A', 120, 999]];
function SpeedDist({ route }) {
  const pts = (route || []).filter((p) => p.v != null);
  if (pts.length < 2) return null;
  const pc = BUCKETS.map(([, , lo, hi]) => (pts.filter((p) => p.v >= lo && p.v < hi).length / pts.length) * 100);
  return (
    <View style={[s.card, { marginBottom: 12 }]}>
      <Text style={s.cLabel}>HIZ DAĞILIMI (km/s)</Text>
      <View style={[s.bar, { height: 8, borderRadius: 4 }]}>{BUCKETS.map((b, i) => <View key={i} style={{ flex: Math.max(pc[i], 0.001), backgroundColor: b[1] }} />)}</View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }}>
        {BUCKETS.map((b, i) => <View key={i}><Text style={[s.itemSub, { color: b[1] }]}>● {b[0]}</Text><Text style={s.itemTitle}>{Math.round(pc[i])}%</Text></View>)}
      </View>
    </View>
  );
}

function MonthChart({ trips }) {
  const now = new Date(), months = [];
  for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ k: d.getFullYear() * 12 + d.getMonth(), label: d.toLocaleString('tr-TR', { month: 'short' }), v: 0, n: 0 }); }
  trips.forEach((t) => { const d = new Date(t.start), m = months.find((x) => x.k === d.getFullYear() * 12 + d.getMonth()); if (m) { m.v += t.dist; m.n++; } });
  const cur = months[5], prev = months[4].v, pct = prev > 0 ? ((cur.v - prev) / prev) * 100 : null;
  const W = 300, H = 90, max = Math.max(...months.map((m) => m.v), 1);
  const pts = months.map((m, i) => [(i / 5) * W, H - (m.v / max) * (H - 10) - 5]);
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return (
    <View style={[s.card, { flexBasis: '100%' }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={s.itemSub}>Bu Ay</Text>
        {pct != null && <Text style={{ color: pct >= 0 ? '#34C759' : '#FF453A', fontWeight: '700' }}>{pct >= 0 ? '↗' : '↘'} {Math.abs(Math.round(pct))}% geçen aya göre</Text>}
      </View>
      <Text style={s.cValue}>{cur.v.toFixed(1)}<Text style={s.cUnit}> km · {cur.n} sürüş</Text></Text>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ marginTop: 14 }}>
        <Path d={`${line} L${W} ${H} L0 ${H} Z`} fill="#34C75922" />
        <Path d={line} stroke="#34C759" strokeWidth={3} fill="none" />
      </Svg>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>{months.map((m) => <Text key={m.k} style={s.itemSub}>{m.label}</Text>)}</View>
    </View>
  );
}

const METRICS = [['total_km', 'Toplam km', 'km'], ['top_speed', 'Top Speed', 'km/s'], ['avg_speed', 'Ort. Hız', 'km/s']];
let boardCache = [];
function Board({ me, friends }) {
  const [rows, setRows] = useState(boardCache);
  const [busy, setBusy] = useState(false);
  const [mi, setMi] = useState(0);
  const [type, setType] = useState('km');
  const [period, setPeriod] = useState('month');
  const [fr, setFr] = useState(false);
  const load = async () => {
    if (!online) return;
    setBusy(true);
    try {
      const sel = 'username,total_km,top_speed,avg_speed,trips,month_km,month_key,car_brand,car_model,car_year';
      let r = await api(`profiles?select=${sel},avg_score,month_score&limit=500`);
      if (!r.ok) r = await api(`profiles?select=${sel}&limit=500`); // puan kolonları sunucuda henüz yoksa
      const j = await r.json(); if (Array.isArray(j)) { boardCache = j; setRows(j); } else setRows([]);
    } catch { setRows(boardCache); }
    setBusy(false);
  };
  useEffect(() => { load(); }, []);
  if (!online) return <View style={{ flex: 1, padding: 20 }}><Text style={s.title}>Sıralama</Text><Text style={s.itemSub}>Sıralama sunucusu henüz bağlanmadı.</Text></View>;
  const nk = monthKey(new Date()), car = me.car || {};
  const isScore = type === 'score';
  const mk = isScore ? (period === 'month' ? 'month_score' : 'avg_score') : type === 'car' && mi > 0 ? METRICS[mi][0] : period === 'month' ? 'month_km' : 'total_km';
  const monthly = mk === 'month_km' || mk === 'month_score', mu = isScore ? 'puan' : mk.endsWith('km') ? 'km' : 'km/s';
  const dist = (r) => (monthly ? r.month_km : r.total_km) || 0;
  const list = rows.filter((r) => (type !== 'car' || (r.car_brand === car.brand && r.car_model === car.model)) && (!monthly || r.month_key === nk) && (!isScore || (r[mk] != null && dist(r) >= (monthly ? 20 : 50))) && (!fr || r.username === me.username || friends.includes(r.username))).sort((a, b) => (b[mk] || 0) - (a[mk] || 0));
  const val = (r) => (mu === 'km' ? (r[mk] || 0).toFixed(1) : Math.round(r[mk] || 0));
  const cap = isScore ? (monthly ? "Bu ayın sürüş puanı sıralaması (en az 20 km). Her ayın 1'inde sıfırlanır." : 'Tüm zamanların ortalama sürüş puanı (en az 50 km)') : type === 'car' ? `${car.brand} ${car.model} kullananlar · ${monthly ? 'bu ay' : 'tüm zamanlar'}` : monthly ? "Bu ayın km sıralaması. Her ayın 1'inde sıfırlanır." : 'Tüm zamanların toplam km sıralaması';
  const sub = (r) => [r.car_brand ? `${r.car_brand} ${r.car_model} ${r.car_year || ''}`.trim() : null, isScore ? `${dist(r).toFixed(0)} km` : null, monthly || isScore ? null : `${r.trips} sürüş`].filter(Boolean).join(' · ');
  const Pod = ({ r, n, h }) => !r ? <View style={{ flex: 1 }} /> : (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end' }}>
      {n === 1 && <Ionicons name="trophy" size={22} color="#FFD60A" />}
      <View style={[s.pAv, n === 1 && { width: 72, height: 72, borderRadius: 36, borderColor: '#FFD60A' }]}><Text style={s.pLetter}>{r.username[0].toUpperCase()}</Text></View>
      <Text style={s.itemTitle} numberOfLines={1}>{r.username}</Text>
      <Text style={{ color: n === 1 ? '#FFD60A' : C.text, fontWeight: '700' }}>{val(r)} <Text style={s.itemSub}>{mu}</Text></Text>
      <View style={[s.pBlock, { height: h, borderColor: n === 1 ? '#FFD60A' : C.line }]}><Text style={[s.rank, { width: undefined, color: n === 1 ? '#FFD60A' : C.text }]}>{n}</Text></View>
    </View>
  );
  return (
    <FlatList
      data={list.slice(3)}
      keyExtractor={(r) => r.username}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={load} tintColor={C.accent} />}
      contentContainerStyle={{ padding: 20, paddingBottom: 120 }}
      ListHeaderComponent={
        <View>
          <Text style={s.title}>TripRank</Text>
          <View style={[s.seg, { position: 'relative', top: 0, alignSelf: 'flex-start', marginBottom: 14 }]}>
            {[['km', 'Km'], ['score', 'Puan'], ['car', 'Araç']].map(([k, l]) => (
              <TouchableOpacity key={k} style={[s.segBtn, { paddingHorizontal: 20 }, type === k && s.segActive]} onPress={() => setType(k)}><Text style={[s.segText, type === k && { color: C.text }]}>{l}</Text></TouchableOpacity>
            ))}
          </View>
          <Text style={[s.itemSub, { marginBottom: 12 }]}>{cap}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <TouchableOpacity style={s.fpill} onPress={() => setFr(!fr)}><Ionicons name="people" size={16} color={C.text} /><Text style={s.navText}>{fr ? 'Arkadaşlar' : 'Herkes'}</Text></TouchableOpacity>
            <TouchableOpacity style={s.fpill} onPress={() => setPeriod(period === 'month' ? 'all' : 'month')}><Ionicons name="calendar" size={16} color={C.text} /><Text style={s.navText}>{period === 'month' ? 'Aylık' : 'Tümü'}</Text></TouchableOpacity>
            {type === 'car' && <TouchableOpacity style={s.fpill} onPress={() => setMi((mi + 1) % 3)}><Ionicons name="stats-chart" size={16} color={C.text} /><Text style={s.navText}>{mi === 0 && monthly ? 'Aylık km' : METRICS[mi][1]}</Text></TouchableOpacity>}
          </View>
          {fr && friends.length === 0 && <Text style={[s.itemSub, { marginBottom: 12 }]}>Henüz arkadaşın yok. Soldaki menüden Arkadaşlar bölümüne gidip ekleyebilirsin.</Text>}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginBottom: 16 }}>
            <Pod r={list[1]} n={2} h={64} /><Pod r={list[0]} n={1} h={92} /><Pod r={list[2]} n={3} h={48} />
          </View>
        </View>
      }
      ListEmptyComponent={list.length ? null : <Text style={s.hint}>{isScore ? `${monthly ? 'Bu ay' : 'Henüz'} yeterli sürüş yapan kimse yok (en az ${monthly ? 20 : 50} km).` : type === 'car' ? 'Aynı aracı kullanan kimse yok.' : monthly ? 'Bu ay henüz kimse sürmedi.' : 'Henüz kimse yok.'}</Text>}
      renderItem={({ item, index }) => (
        <View style={[s.item, { flexDirection: 'row', alignItems: 'center' }, item.username === me.username && { borderWidth: 1, borderColor: C.accent }]}>
          <Text style={s.rank}>{index + 4}</Text>
          <View style={[s.pAv, { width: 40, height: 40, borderRadius: 20, marginRight: 12 }]}><Text style={s.pLetter}>{item.username[0].toUpperCase()}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={s.itemTitle}>{item.username}</Text>
            <Text style={s.itemSub}>{sub(item)}</Text>
          </View>
          <Text style={s.itemTitle}>{val(item)} <Text style={s.itemSub}>{mu}</Text></Text>
        </View>
      )}
    />
  );
}

const lcNew = () => ({ phase: 'wait', t0: null, last: null, dist: 0, t100: null, t200: null, tq: null, trap: null, max: 0 });
// t: ms, v: km/s. 0-100, 0-200 ve çeyrek mil süreleri; örnekler arası doğrusal ara değerleme
function lcStep(st, t, v) {
  const p = st.last; st.last = { t, v };
  if (st.phase === 'wait') {
    if (v >= 2) { st.phase = 'run'; st.t0 = p ? Math.max(p.t, t - (v * (t - p.t)) / Math.max(v - p.v, 0.01)) : t; if (!p) return st; }
    else return st;
  }
  if (st.phase !== 'run' || !p) return st;
  const dt = (t - p.t) / 1000, d0 = st.dist;
  st.dist += (((p.v + v) / 2) / 3.6) * dt;
  st.max = Math.max(st.max, v);
  const cross = (target) => p.t + ((target - p.v) / (v - p.v)) * (t - p.t);
  if (st.t100 == null && p.v < 100 && v >= 100) st.t100 = (cross(100) - st.t0) / 1000;
  if (st.t200 == null && p.v < 200 && v >= 200) st.t200 = (cross(200) - st.t0) / 1000;
  if (st.tq == null && st.dist >= 402.34) { const f = (402.34 - d0) / (st.dist - d0), tc = p.t + f * (t - p.t); st.tq = (tc - st.t0) / 1000; st.trap = p.v + f * (v - p.v); }
  if ((st.t200 != null && st.tq != null) || (st.max > 40 && v < st.max - 20) || t - st.t0 > 60000) st.phase = 'done';
  return st;
}
function LaunchScreen({ vehicle, runs, onSave, onClose }) {
  const [phase, setPhase] = useState('idle'), [cnt, setCnt] = useState(5), [spd, setSpd] = useState(0), [el, setEl] = useState(0), [res, setRes] = useState(null);
  const lc = useRef(null), ph = useRef('idle'), sub = useRef(null), tick = useRef(null), run = useRef(null), t0 = useRef(0), vref = useRef(0), P = useRef({});
  P.current = { onSave };
  const setP = (p) => { ph.current = p; setPhase(p); };
  function finish(st) {
    clearInterval(tick.current);
    const r = { id: Date.now(), t: Date.now(), t100: st.t100, t200: st.t200, t100200: st.t100 != null && st.t200 != null ? st.t200 - st.t100 : null, tq: st.tq, trap: st.trap, max: st.max };
    setRes(r); setP('done');
    if (r.t100 != null || r.t200 != null || r.tq != null) P.current.onSave(r);
  }
  useEffect(() => {
    let alive = true;
    const onLoc = (loc) => {
      if (!alive || loc.coords.accuracy > 30) return;
      const v = Math.max(0, (loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : 0) * 3.6);
      vref.current = v; setSpd(v);
      if (ph.current === 'armed' || ph.current === 'run') {
        const st = lc.current; lcStep(st, loc.timestamp, v);
        if (st.phase === 'run' && ph.current === 'armed') { setP('run'); t0.current = Date.now() - (loc.timestamp - st.t0); }
        if (st.phase === 'done') finish(st);
      }
    };
    const stopW = () => { if (sub.current && sub.current.remove) sub.current.remove(); sub.current = null; };
    const startW = () => {
      if (sub.current || !alive) return;
      sub.current = {}; // başlatılıyor
      Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 100, distanceInterval: 0 }, onLoc).then((x) => { if (alive && sub.current) sub.current = x; else x.remove(); }).catch(() => { sub.current = null; });
    };
    // Ölçüm sürmüyorsa uygulama arka plana geçince konum okumayı durdur (pil), geri gelince aynı ayarlarla başlat
    const as = AppState.addEventListener('change', (x) => { if (x === 'active') startW(); else if (ph.current === 'idle' || ph.current === 'done') stopW(); });
    if (AppState.currentState === 'active') startW();
    return () => { alive = false; stopW(); as.remove(); clearInterval(tick.current); clearInterval(run.current); };
  }, []);
  useEffect(() => {
    clearInterval(run.current);
    if (phase === 'run') run.current = setInterval(() => setEl((Date.now() - t0.current) / 1000), 50);
    return () => clearInterval(run.current);
  }, [phase]);
  const start = () => {
    if (vref.current > 5) return AlertX.alert('Önce dur', 'Launch Control için araç duruyor olmalı.');
    setRes(null); setEl(0); setP('count'); setCnt(5); Vibration.vibrate(60);
    let n = 5; clearInterval(tick.current);
    tick.current = setInterval(() => {
      n -= 1;
      if (n > 0) { setCnt(n); Vibration.vibrate(60); } else { clearInterval(tick.current); lc.current = lcNew(); setP('armed'); Vibration.vibrate(400); }
    }, 1000);
  };
  const cancel = () => { clearInterval(tick.current); setP('idle'); };
  const best = (k) => { const v = runs.map((r) => r[k]).filter((x) => x != null); return v.length ? Math.min(...v) : null; };
  const f2 = (x) => (x == null ? '—' : x.toFixed(2) + ' sn');
  const R = res || {};
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Launch Control</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>{vehicle ? `${vehicle.brand} ${vehicle.model}` : ''}</Text>
          <View style={[s.card, { flexBasis: undefined, marginTop: 12, alignItems: 'center', paddingVertical: 26 }]}>
            {phase === 'idle' && <Text style={s.lcBig}>HAZIR</Text>}
            {phase === 'count' && <Text style={[s.lcBig, { fontSize: 110 }]}>{cnt}</Text>}
            {phase === 'armed' && <Text style={[s.lcBig, { color: '#34C759' }]}>GAZ!</Text>}
            {phase === 'run' && <Text style={s.lcBig}>{el.toFixed(2)}</Text>}
            {phase === 'done' && <Text style={s.lcBig}>{R.t100 != null ? R.t100.toFixed(2) : R.tq != null ? R.tq.toFixed(2) : '—'}</Text>}
            <Text style={s.itemSub}>{phase === 'done' ? (R.t100 != null ? '0–100 km/s (sn)' : 'süre (sn)') : phase === 'armed' ? 'Hareket edince sayaç başlar' : 'saniye'}</Text>
            <Text style={[s.itemTitle, { marginTop: 10 }]}>{Math.round(spd)} km/s</Text>
          </View>
          {phase === 'idle' || phase === 'done' ? <TouchableOpacity style={s.btn} onPress={start}><Text style={s.btnText}>{phase === 'done' ? 'Tekrar dene' : 'Başlat'}</Text></TouchableOpacity> : null}
          {(phase === 'count' || phase === 'armed') && <TouchableOpacity style={[s.btn, { backgroundColor: C.card }]} onPress={cancel}><Text style={[s.btnText, { color: '#FF6B6B' }]}>İptal</Text></TouchableOpacity>}
          {phase === 'run' && <TouchableOpacity style={[s.btn, { backgroundColor: C.card }]} onPress={() => finish(lc.current)}><Text style={[s.btnText, { color: C.accent }]}>Bitir</Text></TouchableOpacity>}
          {phase === 'done' && (
            <View style={[s.card, { flexBasis: undefined, marginTop: 14 }]}>
              {[['0–100', R.t100], ['100–200', R.t100200], ['0–200', R.t200]].map(([l, v]) => <View key={l} style={s.lcRow}><Text style={s.itemTitle}>{l} km/s</Text><Text style={s.itemTitle}>{f2(v)}</Text></View>)}
              <View style={s.lcRow}><Text style={s.itemTitle}>¼ mil (402 m)</Text><Text style={s.itemTitle}>{R.tq != null ? `${R.tq.toFixed(2)} sn · ${Math.round(R.trap)} km/s` : '—'}</Text></View>
              <View style={s.lcRow}><Text style={s.itemSub}>En yüksek hız</Text><Text style={s.itemSub}>{Math.round(R.max || 0)} km/s</Text></View>
            </View>
          )}
          <Text style={s.sec}>Rekorların</Text>
          <View style={s.grid}>
            <View style={s.card}><Text style={s.cLabel}>0–100</Text><Text style={s.cValue}>{f2(best('t100'))}</Text></View>
            <View style={s.card}><Text style={s.cLabel}>100–200</Text><Text style={s.cValue}>{f2(best('t100200'))}</Text></View>
            <View style={s.card}><Text style={s.cLabel}>0–200</Text><Text style={s.cValue}>{f2(best('t200'))}</Text></View>
            <View style={s.card}><Text style={s.cLabel}>¼ mil</Text><Text style={s.cValue}>{f2(best('tq'))}</Text></View>
          </View>
          <Text style={[s.hint, { textAlign: 'left' }]}>Sadece kapalı pist ya da özel alanda dene, trafikte hız denemesi yapma. Ölçüm telefonun GPS hızından yapılır; ±0,2–0,3 sn sapabilir, resmi sonuç değildir.</Text>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
function LaunchSection({ runs }) {
  const best = (k) => { const v = runs.map((r) => r[k]).filter((x) => x != null); return v.length ? Math.min(...v) : null; };
  const f = (x) => (x == null ? '—' : x.toFixed(2));
  return (
    <View>
      <Text style={s.sec}>Launch Control</Text>
      <Grid>
        <Card icon="timer" color="#34C759" label="0–100" value={f(best('t100'))} unit="sn" />
        <Card icon="timer" color={C.warn} label="100–200" value={f(best('t100200'))} unit="sn" />
        <Card icon="timer" color="#FF453A" label="0–200" value={f(best('t200'))} unit="sn" />
        <Card icon="flag" color={C.accent} label="¼ mil" value={f(best('tq'))} unit="sn" />
      </Grid>
      {runs.length === 0 && <Text style={s.hint}>Henüz deneme yok. Menü → Launch Control.</Text>}
    </View>
  );
}
const TRIP_TAGS = ['İş', 'Tatil', 'Pist', 'Günlük', 'Gezi'];
const MOVE_DAYS = 3; // sürüş bittikten sonra kaç gün içinde başka araca aktarılabilir
const canMove = (t) => Date.now() - (t.start + (t.duration || 0) * 1000) <= MOVE_DAYS * 864e5;
const TAG_COL = { İş: '#5B5BE0', Tatil: '#FF9500', Pist: '#FF453A', Günlük: '#34C759', Gezi: '#BF5AF2' };
function TagSheet({ title, cur, onPick, onClose }) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>{title}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {TRIP_TAGS.map((g) => <TouchableOpacity key={g} style={[s.fpill, { borderWidth: 1, borderColor: TAG_COL[g], backgroundColor: cur === g ? TAG_COL[g] + '55' : C.card }]} onPress={() => onPick(g)}><Text style={s.navText}>{g}</Text></TouchableOpacity>)}
          </View>
          {!!cur && <TouchableOpacity onPress={() => onPick(null)}><Text style={{ color: '#FF6B6B', textAlign: 'center', padding: 14 }}>Etiketi kaldır</Text></TouchableOpacity>}
          <TouchableOpacity onPress={onClose}><Text style={{ color: C.accent, textAlign: 'center', padding: 12 }}>Kapat</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
// Seçenek düğmesi: basınca seçenekler düğmenin altında yüzen bir pencerede açılır, sayfadaki içerik kaymaz
function DropFilter({ label, options, value, onPick }) {
  const [anchor, setAnchor] = useState(null), ref = useRef(null), { width: SW, height: SH } = Dimensions.get('window');
  const open = () => ref.current && ref.current.measureInWindow((x, y, w, h) => setAnchor({ x, y, w, h }));
  return (
    <View ref={ref} collapsable={false} style={{ flex: 1 }}>
      <TouchableOpacity style={[s.fpill, { justifyContent: 'space-between' }]} onPress={open}>
        <Text style={s.navText} numberOfLines={1}>{label}</Text><Ionicons name="chevron-down" size={16} color={C.dim} />
      </TouchableOpacity>
      {anchor && (
        <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setAnchor(null)}>
          <View style={{ flex: 1 }}>
            <TouchableOpacity activeOpacity={1} style={StyleSheet.absoluteFill} onPress={() => setAnchor(null)} />
            <View style={{ position: 'absolute', left: Math.max(12, Math.min(anchor.x, SW - 232)), top: anchor.y + anchor.h + 6, width: Math.max(anchor.w, 220), maxHeight: Math.max(160, Math.min(340, SH - anchor.y - anchor.h - 40)), backgroundColor: C.card, borderRadius: 20, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
              <ScrollView nestedScrollEnabled>
                {options.map(([l, v]) => <TouchableOpacity key={String(v)} style={{ paddingVertical: 13, paddingHorizontal: 16 }} onPress={() => { setAnchor(null); onPick(v); }}><Text style={[s.itemTitle, v === value && { color: C.accent }]}>{l}</Text></TouchableOpacity>)}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}
function ProfileEdit({ me, onAvatar, onCover, onClose }) {
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.root}>
        <ScrollView>
          <View style={{ height: 230, backgroundColor: C.card }}>
            {!!me.cover && <Image source={{ uri: me.cover }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
            <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0004' }]} />
            <TouchableOpacity onPress={onClose} style={{ position: 'absolute', top: 40, left: 16, width: 44, height: 44, borderRadius: 22, backgroundColor: '#0007', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="chevron-back" size={26} color="#fff" /></TouchableOpacity>
            <TouchableOpacity onPress={onCover} style={{ position: 'absolute', top: 40, right: 16, height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: '#0007', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>Arka planı değiştir</Text></TouchableOpacity>
          </View>
          <View style={{ marginTop: -30, backgroundColor: C.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30, alignItems: 'center', paddingHorizontal: 20, paddingBottom: 40, minHeight: 520 }}>
            <TouchableOpacity onPress={onAvatar} style={{ marginTop: -62, width: 124, height: 124, borderRadius: 62, borderWidth: 4, borderColor: C.bg, backgroundColor: C.card, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
              {!!me.avatar && <Image source={{ uri: me.avatar }} style={StyleSheet.absoluteFill} />}
              <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0005', alignItems: 'center', justifyContent: 'center' }]}><Ionicons name="camera" size={40} color="#fff" /></View>
            </TouchableOpacity>
            <TouchableOpacity onPress={onAvatar}><Text style={{ color: C.accent, fontSize: 17, fontWeight: '700', marginTop: 14 }}>Fotoğrafı Değiştir</Text></TouchableOpacity>
            <View style={{ width: '100%', backgroundColor: C.card, borderRadius: 20, padding: 18, marginTop: 28, flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ color: C.dim, fontSize: 16 }}>Kullanıcı adı</Text>
              <Text style={{ color: C.text, fontSize: 16, fontWeight: '700' }}>{me.username}</Text>
            </View>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}
function Profile({ me, trips, terr, rates, launches = [], onUpdate, onAvatar, onCover, onDelete, onMove, onDetail, editing, onEditClose }) {
  const [sel, setSel] = useState(null), [ptab, setPtab] = useState('info'), [mSel, setMSel] = useState(null), [tagF, setTagF] = useState(null), [tagFor, setTagFor] = useState(null), [xfer, setXfer] = useState(null), [moveAsk, setMoveAsk] = useState(null);
  const askMove = (ids, done) => {
    const others = (me.vehicles || []).filter((v) => v.id !== (me.vid || 'v0'));
    if (!others.length) return AlertX.alert('Başka araç yok', 'Önce Araç sekmesinden aktarılacak aracı ekle.');
    setMoveAsk({ ids, done, others });
  };
  useBack(!!sel, () => setSel(null));
  useEffect(() => { onDetail && onDetail(!!sel); }, [!!sel]);
  const moveEl = moveAsk ? <VehicleAsk info={{ n: moveAsk.ids.length, cur: null }} vehicles={moveAsk.others} title="Hangi araca aktarılsın?" sub={`${moveAsk.ids.length} sürüş seçili. Aktarılacak aracı seç.`} btn="Vazgeç" onPick={(id) => { onMove(moveAsk.ids, id); if (moveAsk.done) moveAsk.done(); setMoveAsk(null); }} onClose={() => setMoveAsk(null)} /> : null;
  if (sel) return (<><Detail rates={rates} t={trips.find((x) => x.id === sel.id) || sel} onBack={() => setSel(null)} onDelete={() => AlertX.alert('Sürüş silinsin mi?', 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => { onDelete(sel.id); setSel(null); } }])} onUpdate={onUpdate} onTransfer={canMove(sel) ? () => askMove([sel.id], () => setSel(null)) : undefined} />{moveEl}</>);
  const tt = totals(trips), avgS = avgScore(trips);
  const lp = tt.left + tt.right ? (tt.left / (tt.left + tt.right)) * 100 : 50;
  const ym = (ts) => { const d = new Date(ts); return d.getFullYear() * 12 + d.getMonth(); };
  const keys = [...new Set(trips.map((t) => ym(t.start)))].sort((a, b) => b - a), mk = keys.includes(mSel) ? mSel : keys[0];
  const tf = TRIP_TAGS.includes(tagF) ? tagF : null;
  const monthLabel = (k) => new Date(Math.floor(k / 12), k % 12, 1).toLocaleString('tr-TR', { month: 'long', year: 'numeric' });
  const mTrips = trips.filter((t) => ym(t.start) === mk && (!tf || t.tag === tf));
  return (
    <View style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={{ paddingBottom: 120 }}>
      <View style={{ padding: 20, paddingBottom: 0 }}>
        <View style={[s.row, { alignItems: 'center' }]}>
          <TouchableOpacity onPress={onAvatar}>
            {me.avatar ? <Image style={s.avatar} source={{ uri: me.avatar }} /> : <View style={[s.avatar, { alignItems: 'center', justifyContent: 'center' }]}><Ionicons name="camera" size={28} color={C.dim} /></View>}
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.name}>{me.username}</Text>
            {me.car ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>{LOGOS[me.car.brand] ? <BrandLogo brand={me.car.brand} size={26} bare onDark={!!me.cover || C.bg === DARK.bg} /> : null}<Text style={[s.itemSub, { marginTop: 0 }]}>{`${LOGOS[me.car.brand] ? '' : me.car.brand + ' '}${carName(me.car)} · ${me.car.year}`}</Text></View> : null}
          </View>
        </View>
      </View>
      <View style={{ padding: 20, paddingTop: 8 }}>
      <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.line }}>
        {[['info', 'speedometer-outline'], ['logs', 'list-outline']].map(([k, ic]) => (
          <TouchableOpacity key={k} onPress={() => setPtab(k)} style={{ flex: 1, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 2, marginBottom: -1, borderBottomColor: ptab === k ? C.accent : 'transparent' }}>
            <Ionicons name={ic} size={22} color={ptab === k ? C.accent : C.dim} />
          </TouchableOpacity>
        ))}
      </View>
      {ptab === 'info' && (
        <View style={{ marginTop: 12 }}>
          <Grid>
            <MonthChart trips={trips} />
            <Card icon="navigate" color={C.accent} label="Toplam Mesafe" value={tt.dist.toFixed(1)} unit="km" />
            <Card icon="time" color={C.warn} label="Toplam Süre" value={fmtDur(tt.time)} />
            <Card icon="pause-circle" color="#BF5AF2" label="Durma Süresi" value={fmtDur(tt.still)} />
            <Card icon="layers" color="#34C759" label="Toplam Trip" value={tt.n} />
            <Card wide icon="flash" color="#FF453A" label="Top Speed" value={Math.round(tt.top)} unit="km/h" />
          </Grid>
        </View>
      )}
      {ptab === 'logs' && (
        <View style={{ marginTop: 4 }}>
          {keys.length > 0 && (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <DropFilter label={monthLabel(mk)} options={keys.map((k) => [monthLabel(k), k])} value={mk} onPick={setMSel} />
              <DropFilter label={tf || 'Tüm etiketler'} options={[['Tüm etiketler', null], ...TRIP_TAGS.map((g) => [g, g])]} value={tf} onPick={setTagF} />
              <TouchableOpacity style={[s.fpill, xfer && { backgroundColor: C.sel }]} onPress={() => setXfer(xfer ? null : [])}><Ionicons name={xfer ? 'close' : 'swap-horizontal'} size={16} color={C.text} /><Text style={s.navText}>{xfer ? 'Vazgeç' : 'Aktar'}</Text></TouchableOpacity>
            </View>
          )}
          {trips.length === 0 && <Text style={s.hint}>Henüz sürüş yok. Sağ alttaki oynat tuşuyla başlat.</Text>}
          <View style={{ marginTop: 12 }}>
            {mTrips.map((t) => (
              <TouchableOpacity key={t.id} style={[s.item, { flexDirection: 'row', alignItems: 'center' }, xfer && !canMove(t) && { opacity: 0.5 }]} onPress={() => {
                if (!xfer) return setSel(t);
                if (!canMove(t)) return AlertX.alert('Süre doldu', `Sürüşler yalnızca bittikten sonraki ${MOVE_DAYS} gün içinde aktarılabilir.`);
                setXfer((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id]));
              }}>
                {xfer && <Ionicons name={!canMove(t) ? 'lock-closed' : xfer.includes(t.id) ? 'checkbox' : 'square-outline'} size={22} color={xfer.includes(t.id) ? C.accent : C.dim} style={{ marginRight: 12 }} />}
                <View style={{ flex: 1 }}>
                  <Text style={s.itemTitle}>{fmtDate(t.start)}</Text>
                  <Text style={s.itemSub}>{t.dist.toFixed(1)} km • {fmtTime(t.duration)} • maks. {Math.round(t.max)} km/s</Text>
                </View>
                {!xfer && (
                  <TouchableOpacity onPress={() => setTagFor(t)} style={[s.fpill, { paddingVertical: 8, paddingHorizontal: 12, backgroundColor: t.tag ? TAG_COL[t.tag] + '33' : C.line }]}>
                    {!t.tag && <Ionicons name="pricetag-outline" size={14} color={C.text} />}
                    <Text style={[s.navText, { fontSize: 13 }, t.tag && { color: TAG_COL[t.tag], fontWeight: '700' }]}>{t.tag || 'Etiket'}</Text>
                  </TouchableOpacity>
                )}
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}
      {ptab === 'info' && (<>
      <Text style={s.sec}>Manevralar</Text>
      <Grid>
        <Card icon="arrow-undo" color="#5B5BE0" label="Sol Dönüşler" value={tt.left} />
        <Card icon="arrow-redo" color="#FF2D55" label="Sağ Dönüşler" value={tt.right} />
        <Card icon="alert-circle" color="#E5575A" label="Fren Olayları" value={tt.brake} />
        <Card icon="rocket" color={C.warn} label="Sert Hızlanma" value={tt.hacc} />
        <View style={[s.card, { flexBasis: '100%' }]}>
          <Text style={s.itemTitle}>Dönüş Tercihi</Text>
          <View style={s.bar}>
            <View style={{ flex: Math.max(lp, 0.001), backgroundColor: '#5B5BE0', justifyContent: 'center', alignItems: 'center' }}><Text style={s.barText}>{lp.toFixed(1)}%</Text></View>
            <View style={{ flex: Math.max(100 - lp, 0.001), backgroundColor: '#FF2D55', justifyContent: 'center', alignItems: 'center' }}><Text style={s.barText}>{(100 - lp).toFixed(1)}%</Text></View>
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}><Text style={s.itemSub}>Sol</Text><Text style={s.itemSub}>Sağ</Text></View>
        </View>
        <Card icon="arrow-down-circle" color="#FF453A" label="Maks. Yavaşlama" value={tt.dec.toFixed(1)} unit="m/s²" />
        <Card icon="arrow-up-circle" color="#34C759" label="Maks. İvme" value={tt.acc.toFixed(1)} unit="m/s²" />
        <Card wide icon="speedometer-outline" color={C.warn} label="Tepe G-Kuvveti" value={tt.g.toFixed(2)} unit="G" />
      </Grid>
      <Text style={s.sec}>Daha Fazla İstatistik</Text>
      <Grid>
        <Card icon="stop-circle" color={C.dim} label="Toplam Durak" value={tt.stops} />
        <Card icon="swap-horizontal" color={C.dim} label="Ort. Trip Uzunluğu" value={(tt.n ? tt.dist / tt.n : 0).toFixed(1)} unit="km" />
        <Card wide icon="ribbon" color={avgS == null ? C.dim : scoreInfo(avgS)[1]} label="Ort. Sürüş Puanı" value={avgS == null ? '—' : Math.round(avgS)} unit="/ 100" />
        <Card wide icon="map" color="#BF5AF2" label="Ele Geçirilen Bölge" value={terr} />
      </Grid>
            <LaunchSection runs={launches} />
      </>)}
      {tagFor && <TagSheet title="Etiket" cur={tagFor.tag || null} onPick={(g) => { onUpdate(tagFor.id, { tag: g }); setTagFor(null); }} onClose={() => setTagFor(null)} />}
      {editing && <ProfileEdit me={me} onAvatar={onAvatar} onCover={onCover} onClose={onEditClose} />}
      </View>
    </ScrollView>
    {xfer && (
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 16, right: 16, bottom: 100 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card, borderRadius: 24, borderWidth: 1, borderColor: C.line, padding: 12, paddingLeft: 18, elevation: 8 }}>
          <View style={{ flex: 1 }}>
            <Text style={s.itemTitle}>{xfer.length ? `${xfer.length} sürüş seçili` : 'Aktarılacak sürüşleri seç'}</Text>
            <Text style={s.itemSub}>{`Bittikten sonra ${MOVE_DAYS} gün içindekiler aktarılır`}</Text>
          </View>
          <TouchableOpacity disabled={!xfer.length} style={{ backgroundColor: C.accent, borderRadius: 22, paddingVertical: 12, paddingHorizontal: 22, opacity: xfer.length ? 1 : 0.35 }} onPress={() => askMove(xfer, () => setXfer(null))}><Text style={s.btnText}>Aktar</Text></TouchableOpacity>
        </View>
      </View>
    )}
    {moveEl}
    </View>
  );
}

// Harita: OpenStreetMap verisi (Leaflet + CARTO karanlık katman). API anahtarı gerekmez.
// Harita kütüphanesi (Leaflet): ilk internetli açılışta indirilip telefona kaydedilir, sonra internetsiz de açılır
const LF = { js: '', css: '' };
(async () => {
  try {
    for (const [k, url] of [['js', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'], ['css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css']]) {
      const f = FileSystem.documentDirectory + 'leaflet_1.9.4.' + k, i = await FileSystem.getInfoAsync(f);
      if (i.exists) LF[k] = await FileSystem.readAsStringAsync(f);
      else { const t = await (await fetch(url)).text(); if (t.length > 1000 && !/^\s*</.test(t)) { await FileSystem.writeAsStringAsync(f, t); LF[k] = t; } }
    }
  } catch {}
})();
const leafletHtml = (interactive) => `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
${LF.js && LF.css && LF.js.indexOf('</script') < 0 ? '<style>' + LF.css + '</style><script>' + LF.js + '</script>' : '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>'}
<style>html,body,#m{margin:0;height:100%;background:#000}.leaflet-control-attribution{font-size:9px}</style></head><body><div id="m"></div><script>
var map=L.map('m',{zoomControl:false,dragging:${interactive},touchZoom:${interactive},doubleClickZoom:${interactive},scrollWheelZoom:false,boxZoom:false,keyboard:false}).setView([39,35],5);
var E='https://services.arcgisonline.com/ArcGIS/rest/services/';
var dk=L.layerGroup([L.tileLayer(E+'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:16,maxZoom:19,attribution:'Esri'}),L.tileLayer(E+'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:16,maxZoom:19})]).addTo(map);
var st=L.layerGroup([L.tileLayer(E+'World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:17,maxZoom:19,attribution:'Esri'}),L.tileLayer(E+'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',{maxNativeZoom:17,maxZoom:19})]);
window.setSat=function(on){if(on){map.removeLayer(dk);st.addTo(map);}else{map.removeLayer(st);dk.addTo(map);}};
var grp=L.layerGroup().addTo(map),cg=L.layerGroup().addTo(map),gg=L.layerGroup().addTo(map),pts=[],me=null,S=500,R=6378137,ks=[],gridOn=false;
function col(v){return v==null?'#6EC7C7':v<50?'#4FD1C5':v<90?'#34C759':v<120?'#FF9500':'#FF453A';}
function inv(x,y){return [(2*Math.atan(Math.exp(y/R))-Math.PI/2)*180/Math.PI,x/R*180/Math.PI];}
window.setRoute=function(p){grp.clearLayers();pts=p;if(p.length<2)return;var cur=[[p[0][0],p[0][1]]],c=col(p[1][2]);
for(var i=1;i<p.length;i++){var k=col(p[i][2]);if(k!==c){L.polyline(cur,{color:c,weight:5}).addTo(grp);cur=[cur[cur.length-1]];c=k;}cur.push([p[i][0],p[i][1]]);}
L.polyline(cur,{color:c,weight:5}).addTo(grp);};
function px(la,lo){return [R*lo*Math.PI/180,R*Math.log(Math.tan(Math.PI/4+la*Math.PI/360))];}
function hexPoly(q,r){var cx=S*Math.sqrt(3)*(q+r/2),cy=S*1.5*r,c=[];for(var i=0;i<6;i++){var t=(60*i-30)*Math.PI/180;c.push(inv(cx+S*Math.cos(t),cy+S*Math.sin(t)));}return c;}
function draw(){cg.clearLayers();gg.clearLayers();var set={};
ks.forEach(function(k){set[k]=1;var a=k.split(':');L.polygon(hexPoly(+a[0],+a[1]),{color:'#7DD3D8',weight:1.5,fillColor:'#2F8F93',fillOpacity:.5}).addTo(cg);});
if(gridOn&&map.getZoom()>=12){var b=map.getBounds(),p1=px(b.getSouth(),b.getWest()),p2=px(b.getNorth(),b.getEast()),r0=Math.floor(p1[1]/(S*1.5))-1,r1=Math.ceil(p2[1]/(S*1.5))+1;
for(var r=r0;r<=r1;r++){var q0=Math.floor(p1[0]/(S*Math.sqrt(3))-r/2)-1,q1=Math.ceil(p2[0]/(S*Math.sqrt(3))-r/2)+1;
for(var q=q0;q<=q1;q++){if(!set[q+':'+r])L.polygon(hexPoly(q,r),{color:'#7DD3D8',weight:1,opacity:.35,fill:false,interactive:false}).addTo(gg);}}}}
map.on('moveend',function(){if(gridOn)draw();});
window.setCells=function(a,g){ks=a;gridOn=!!g;draw();};
var rI=0,rT=null,rM=null,rR=4,pg=L.layerGroup().addTo(map);
function post(o){window.ReactNativeWebView.postMessage(JSON.stringify(o));}
window.rpPause=function(){clearInterval(rT);rT=null;};
window.rpRate=function(r){rR=r;};
window.rpPlay=function(r){rR=r;if(rT||pts.length<2)return;if(rI>=pts.length-1)rI=0;
if(!rM)rM=L.circleMarker([pts[0][0],pts[0][1]],{radius:9,color:'#fff',weight:3,fillColor:'#FF2D55',fillOpacity:1}).addTo(map);
map.setView([pts[Math.floor(rI)][0],pts[Math.floor(rI)][1]],16,{animate:false});var n=0;
rT=setInterval(function(){var p=pts[Math.floor(rI)],v=Math.max(p[2]||40,15);rI+=v/3.6/10*0.06*rR;
if(rI>=pts.length-1){rI=pts.length-1;window.rpPause();post({t:'end',i:rI,n:pts.length});}
p=pts[Math.floor(rI)];rM.setLatLng([p[0],p[1]]);map.setView([p[0],p[1]],map.getZoom(),{animate:false});
if(++n%4===0)post({t:'tick',i:Math.floor(rI),n:pts.length,v:p[2]});},60);};
window.setPeople=function(a){pg.clearLayers();a.forEach(function(p){
var ic=L.divIcon({className:'',html:'<div style="width:42px;height:42px;border-radius:21px;overflow:hidden;background:#1C1C21;border:3px solid '+(p.s?'#FF2D55':'#6EC7C7')+';color:#fff;font:700 15px sans-serif;display:flex;align-items:center;justify-content:center">'+(p.img?'<img src="'+p.img+'" style="width:100%;height:100%;object-fit:cover">':p.u[0].toUpperCase())+'</div>',iconSize:[42,42]});
L.marker([p.lat,p.lon],{icon:ic}).on('click',function(){post({t:'person',u:p.u});}).addTo(pg);});};
window.fit=function(){if(pts.length>1)map.fitBounds(L.latLngBounds(pts.map(function(q){return [q[0],q[1]];})),{padding:[30,30],animate:false});};
var pks=[];window.setParks=function(a){pks.forEach(function(m){map.removeLayer(m);});pks=[];a.forEach(function(p){pks.push(L.marker([p.la,p.lo],{icon:L.divIcon({className:'',html:'<div style="display:flex;flex-direction:column;align-items:center"><div style="width:38px;height:38px;border-radius:19px;background:'+p.c+';border:3px solid #fff;color:#fff;font:700 18px sans-serif;display:flex;align-items:center;justify-content:center">P</div>'+(p.n?'<div style="margin-top:2px;background:#000A;color:#fff;font:600 11px sans-serif;padding:1px 7px;border-radius:8px;white-space:nowrap">'+p.n+'</div>':'')+'</div>',iconSize:[90,58],iconAnchor:[45,19]})}).addTo(map));});};
var meK='dot',meS='',meH=0,meL=null;
window.setMeIcon=function(k,svg){meK=k;meS=svg||'';if(me){map.removeLayer(me);me=null;}if(meL)window.setMe(meL[0],meL[1],false,-1);};
window.setMe=function(la,lo,go,h){var ll=[la,lo];meL=ll;if(h>=0)meH=h;
if(meK==='dot'){if(!me)me=L.circleMarker(ll,{radius:8,color:'#fff',weight:3,fillColor:'#6EC7C7',fillOpacity:1}).addTo(map);else me.setLatLng(ll);}
else{var rot=meK==='pin'?0:meH,html='<div style="width:44px;height:44px;transform:rotate('+rot+'deg)">'+meS+'</div>';
if(!me)me=L.marker(ll,{icon:L.divIcon({className:'',html:html,iconSize:[44,44],iconAnchor:meK==='pin'?[22,42]:[22,22]}),zIndexOffset:1000}).addTo(map);
else{me.setLatLng(ll);var e=me.getElement();if(e&&e.firstChild)e.firstChild.style.transform='rotate('+rot+'deg)';}}
if(go)map.setView(ll,Math.max(map.getZoom(),15),{animate:true});};
</script></body></html>`;

function LeafletMap({ active, route, cells, grid, sat, people, parks, meIcon, cmd, onTick, onPerson, me, follow, fit, interactive = true, style }) {
  const ref = useRef(null);
  const [ready, setReady] = useState(false), [wk, setWk] = useState(0);
  const html = useRef(leafletHtml(interactive)).current;
  const run = (js) => ref.current?.injectJavaScript(js + ';true;');
  useEffect(() => {
    if (!ready) return;
    run(`setRoute(${JSON.stringify((route || []).map((p) => [p.latitude, p.longitude, p.v]))})`);
    if (fit) run('fit()');
  }, [ready, route]);
  useEffect(() => { if (ready) run(`setCells(${JSON.stringify(cells || [])},${!!grid})`); }, [ready, cells, grid]);
  useEffect(() => { if (ready) run(`setSat(${!!sat})`); }, [ready, sat]);
  useEffect(() => { if (ready && active !== false) run('map.invalidateSize()'); }, [ready, active]); // sekme gizliyken boyutu 0 olan harita geri gelince yeniden ölçülür
  useEffect(() => { if (ready) run(`setPeople(${JSON.stringify(people || [])})`); }, [ready, people]);
  useEffect(() => { if (ready && cmd) run(cmd.js); }, [cmd]);
  const pkJson = JSON.stringify(parks || []);
  useEffect(() => { if (ready) run(`setParks(${pkJson})`); }, [ready, pkJson]);
  useEffect(() => { if (ready && meIcon) run(`setMeIcon(${JSON.stringify(meIcon.k)},${JSON.stringify(meIcon.svg)})`); }, [ready, meIcon && meIcon.k, meIcon && meIcon.svg]);
  useEffect(() => { if (ready && me) run(`setMe(${me.latitude},${me.longitude},${!!follow},${me.heading == null || !(me.heading >= 0) ? -1 : me.heading})`); }, [ready, me, follow]);
  return (
    <WebView
      key={wk}
      ref={ref}
      style={style}
      onRenderProcessGone={() => { setReady(false); setWk((k) => k + 1); }}
      onContentProcessDidTerminate={() => { setReady(false); setWk((k) => k + 1); }}
      originWhitelist={['*']}
      source={{ html, baseUrl: 'https://apexdrive.app' }}
      onLoadEnd={() => setReady(true)}
      onMessage={(e) => { try { const m = JSON.parse(e.nativeEvent.data); if (m.t === 'person') onPerson && onPerson(m.u); else if (m.t) onTick && onTick(m); } catch {} }}
      scrollEnabled={false}
      nestedScrollEnabled
      overScrollMode="never"
    />
  );
}

// ---- Bölge fotoğrafları ve videoları ----
const regionMedia = (r) => ({ photos: r.photos || (r.photo ? [r.photo] : []), videos: r.videos || [] });
// Keşfedilen yerleri ile (il) göre gruplar. Güncel konumun ili ve yeni keşfedilenler üstte.
function placeGroups(regions, curKey) {
  const groups = new Map();
  Object.entries(regions || {}).forEach(([k, r]) => {
    if (!r || !r.name) return;
    const [iso, il] = k.split('|'), g = groups.get(il || '') || { il: il || '', iso: iso || '', at: 0, items: [] };
    g.at = Math.max(g.at, r.at || 0);
    g.items.push({ k, name: r.name, il: il || '', at: r.at || 0, ...regionMedia(r) });
    groups.set(il || '', g);
  });
  const curIl = curKey ? curKey.split('|')[1] || '' : null;
  const list = [...groups.values()].sort((a, b) => (b.il === curIl) - (a.il === curIl) || b.at - a.at || a.il.localeCompare(b.il, 'tr'));
  list.forEach((g) => g.items.sort((a, b) => (b.k === curKey) - (a.k === curKey) || b.at - a.at || a.name.localeCompare(b.name, 'tr')));
  return list;
}
const placeLabel = (k) => { if (!k) return ''; const [, il, nm] = k.split('|'); return !nm || nm === il ? `${il || nm || ''} (il geneli)` : `${nm}${il ? ', ' + il : ''}`; };
const mTs = (u) => { const m = /reg_(\d+)_/.exec(String(u)); return m ? +m[1] : 0; };
const mediaOf = (r) => [...r.photos.map((u) => ({ key: u, uri: u })), ...r.videos.map((u) => ({ key: u, uri: u, video: true }))].sort((a, b) => mTs(a.key) - mTs(b.key));
const mediaCount = (r) => { const m = regionMedia(r || {}); return m.photos.length + m.videos.length; };

// "Nereye ekleyeceksin?": yer seç (il geneli ya da ilçe/bölge), altından fotoğraf ya da video ekle
function MediaAddSheet({ regions, cur, recent, initKey, onPick, onClose }) {
  const kb = useKbd(), [q, setQ] = useState(''), [sel, setSel] = useState(initKey || null);
  const tr = (x) => String(x || '').toLocaleLowerCase('tr'), nq = tr(q.trim());
  const groups = placeGroups(regions, null).sort((a, b) => a.il.localeCompare(b.il, 'tr'))
    .map((g) => ({ ...g, ds: g.items.filter((d) => d.name !== g.il && (!nq || tr(d.name).includes(nq) || tr(g.il).includes(nq))).sort((a, b) => a.name.localeCompare(b.name, 'tr')) }))
    .filter((g) => !nq || tr(g.il).includes(nq) || g.ds.length);
  const ilKey = (g) => `${g.iso}|${g.il}|${g.il}`;
  const top = [...new Set([...(recent || []), ...(cur ? [cur.key] : [])])].filter((k) => regions[k]);
  const nm = (k) => (regions[k] && regions[k].name) || (k ? k.split('|')[2] : '') || '';
  const Row = ({ k, text, indent }) => {
    const n = mediaCount(regions[k]);
    return (
      <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingLeft: indent ? 28 : 0 }} onPress={() => setSel(k)}>
        <Ionicons name={sel === k ? 'radio-button-on' : 'radio-button-off'} size={22} color={sel === k ? C.accent : C.dim} />
        <View style={{ flex: 1 }}><Text style={[s.itemTitle, !indent && { fontWeight: '800' }]}>{text}</Text>{n > 0 && <Text style={s.itemSub}>{n} fotoğraf/video</Text>}</View>
      </TouchableOpacity>
    );
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end', paddingBottom: kb }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, height: '85%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>Nereye ekleyeceksin?</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <TextInput style={[s.input, { marginTop: 0, padding: 12 }]} value={q} onChangeText={setQ} placeholder="il ya da ilçe ara" placeholderTextColor={C.dim} />
          <ScrollView style={{ flex: 1, marginTop: 8 }} keyboardShouldPersistTaps="handled">
            {Object.keys(regions).length === 0 && <Text style={s.hint}>Henüz keşfedilmiş bölge yok. Sürüş yaptıkça ya da haritada gezindikçe bölgeler eklenir.</Text>}
            {top.length > 0 && !nq && (
              <View style={{ marginBottom: 6 }}>
                <Text style={[s.itemSub, { marginTop: 8 }]}>Yeni keşfedilen / şu anki bölge</Text>
                {top.map((k) => <Row key={'t' + k} k={k} text={placeLabel(k)} />)}
              </View>
            )}
            {groups.map((g) => (
              <View key={g.il} style={{ marginTop: 6 }}>
                {g.il ? <Row k={ilKey(g)} text={g.il} /> : <Text style={[s.itemSub, { marginTop: 8 }]}>Diğer</Text>}
                {g.ds.map((d) => <Row key={d.k} k={d.k} text={d.name} indent />)}
              </View>
            ))}
          </ScrollView>
          <Text style={[s.itemSub, { marginTop: 8 }]}>{sel ? `Seçili: ${placeLabel(sel)}` : 'Önce bir yer seç'}</Text>
          <TouchableOpacity style={[s.btn, { marginTop: 8 }, !sel && { opacity: 0.4 }]} disabled={!sel} onPress={() => onPick(sel, nm(sel))}><Text style={s.btnText}>Fotoğraf / video ekle</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

function PhotosView({ regions, cur, openAdd, addHere, delMedia }) {
  const [view, setView] = useState(null), T = Math.floor((Dimensions.get('window').width - 56) / 3);
  const groups = placeGroups(regions, cur && cur.key).map((g) => ({ ...g, items: g.items.filter((r) => r.photos.length || r.videos.length) })).filter((g) => g.items.length), all = groups.flatMap((g) => g.items);
  const ask = (k, u) => AlertX.alert('Silinsin mi?', 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => delMedia(k, u) }]);
  const vr = view ? all.find((x) => x.k === view.k) : null;
  return (
    <>
    <ScrollView style={[StyleSheet.absoluteFill, { backgroundColor: C.bg }]} contentContainerStyle={{ padding: 20, paddingTop: 70, paddingBottom: 120 }}>
      {all.length === 0 && <Text style={s.hint}>Henüz fotoğraf ya da video eklemedin. Sağ alttaki + ile ekle.</Text>}
      {groups.map((g) => (
        <View key={g.il} style={{ marginTop: 18 }}>
          <Text style={[s.sec, { marginTop: 0 }]}>{g.il || 'Diğer'}</Text>
          {g.items.map((r) => {
            const title = r.il && r.name === r.il ? `${r.name} (il geneli)` : r.name;
            return (
              <View key={r.k} style={{ marginBottom: 18 }}>
                <Text style={[s.itemTitle, { marginBottom: 8 }]}>{title}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {mediaOf(r).map((m, i) => (
                    <TouchableOpacity key={m.key} style={{ width: T, height: T }} onPress={() => setView({ k: r.k, i })} onLongPress={() => ask(r.k, m.key)}>
                      {m.video ? (
                        <View style={{ width: T, height: T, borderRadius: 16, backgroundColor: '#111', borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }}>
                          <Ionicons name="play-circle" size={40} color="#fff" /><Text style={{ position: 'absolute', left: 8, bottom: 6, color: '#fff', fontSize: 11, fontWeight: '700' }}>VİDEO</Text>
                        </View>
                      ) : <Image source={{ uri: m.uri }} style={{ width: T, height: T, borderRadius: 16 }} />}
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity style={{ width: T, height: T, borderRadius: 16, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' }} onPress={() => addHere(r.k, r.name)}><Ionicons name="add" size={32} color={C.accent} /></TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>
      ))}
      {view && vr && <Gallery items={mediaOf(vr)} start={view.i} onClose={() => setView(null)} onDelete={(u) => ask(view.k, u)} />}
    </ScrollView>
    <TouchableOpacity style={s.addFab} onPress={() => openAdd(cur ? cur.key : null)}><Ionicons name="add" size={32} color="#06101F" /></TouchableOpacity>
    </>
  );
}

const placeCache = { lat: 0, lon: 0, v: null };
async function placeOf(lat, lon) {
  try {
    if (placeCache.v && hav({ latitude: lat, longitude: lon }, { latitude: placeCache.lat, longitude: placeCache.lon }) < 2) return placeCache.v;
    const [a] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lon });
    const v = { d: (a && (a.subregion || a.city || a.district)) || '', c: (a && a.region) || '' };
    placeCache.lat = lat; placeCache.lon = lon; placeCache.v = v;
    return v;
  } catch { return { d: '', c: '' }; }
}
// Yakınlık: aynı ilçe / aynı il (yer bilgisi yoksa 25 km)
const inScope = (p, my, scope, me) => {
  const d = hav({ latitude: p.lat, longitude: p.lon }, me);
  if (!p.loc || !p.loc.c || !my || !my.c) return d <= 25;
  return scope === 'ilce' ? (!!p.loc.d && p.loc.d === my.d) || d <= 3 : p.loc.c === my.c || d <= 25;
};
function ParkPanel({ a, items, me, onClose, onShow, onSet, onOff }) {
  const { width: SW, height: SH } = Dimensions.get('window');
  const fd = (m) => (m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m + ' m');
  const pill = (ic, label, fn, col) => <TouchableOpacity key={label} style={[s.fpill, { paddingVertical: 8, paddingHorizontal: 12, backgroundColor: C.line }]} onPress={fn}><Ionicons name={ic} size={15} color={col || C.text} /><Text style={[s.navText, { fontSize: 13 }, col && { color: col }]}>{label}</Text></TouchableOpacity>;
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        <TouchableOpacity activeOpacity={1} style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={{ position: 'absolute', right: Math.max(12, SW - a.x - a.w), bottom: Math.max(12, SH - a.y - 30), width: Math.min(232, SW - 24), maxHeight: SH * 0.28, backgroundColor: C.card, borderRadius: 20, borderWidth: 1, borderColor: C.line, overflow: 'hidden', elevation: 8 }}>
          <ScrollView>
            {items.map((it, i) => {
              const dm = me && it.p ? Math.round(hav(me, it.p) * 1000) : null;
              return (
                <View key={it.vid} style={{ padding: 14, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: it.color }} /><Text style={[s.itemTitle, { flex: 1 }]} numberOfLines={1}>{it.name}</Text></View>
                  <Text style={s.itemSub}>{it.moving ? 'Şu an sürüşte' : it.p ? `${it.p.when}${dm != null ? ` · sana ${fd(dm)} uzakta` : ''}` : 'Park yeri yok'}</Text>
                  {!it.moving && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {it.p && pill('locate-outline', 'Göster', () => onShow(it.p))}
                      {it.p && pill('navigate-outline', 'Yol tarifi', () => { onClose(); Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${it.p.latitude},${it.p.longitude}&travelmode=walking`).catch(() => {}); })}
                      {pill('pin-outline', it.p ? 'Buraya taşı' : 'Buraya işaretle', () => onSet(it.vid))}
                      {it.p && pill('close-circle-outline', 'Kaldır', () => onOff(it), '#FF453A')}
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
function MapTabInner({ active, route, cells, on, region, regions, name, profile, totalKm, prefs, setPrefs, openAdd, addHere, delMedia, onPan, parks, onParkOff, onParkSet }) {
  const [me, setMe] = useState(null), [cmd, setCmd] = useState(null);
  const goMe = () => (me ? setCmd({ js: `map.setView([${me.latitude},${me.longitude}],17,{animate:true})`, k: Math.random() }) : AlertX.alert('Konum bulunamadı', 'Konum izni verip biraz bekle.'));
  const [parkPop, setParkPop] = useState(null), pbRef = useRef(null);
  const openParks = () => pbRef.current && pbRef.current.measureInWindow((x, y, w, h) => setParkPop({ x, y, w, h }));
  const mapParks = parks.filter((x) => x.p).map((x) => ({ la: x.p.latitude, lo: x.p.longitude, c: x.color, n: parks.length > 1 ? String(x.short).replace(/[<>&"'`$\\]/g, '') : '' }));
  const [seen, setSeen] = useState(false);
  const [mode, setMode] = useState('cells');
  useBack(active && mode !== 'cells', () => setMode('cells'));
  const [sat, setSat] = useState(true);
  const [all, setAll] = useState([]), [avs, setAvs] = useState({}), [person, setPerson] = useState(null), [composer, setComposer] = useState(false), [myst, setMyst] = useState(false), [myPlace, setMyPlace] = useState(null);
  const scope = prefs.scope || 'il', self = profile && profile.username;
  const people = useMemo(() => (me ? all.filter((p) => inScope(p, myPlace, scope, me)) : []).map((p) => ({ ...p, ...(p.u === self ? { lat: me.latitude, lon: me.longitude } : {}), img: p.u === self ? (profile.thumb || profile.avatar || '') : avs[p.u] || '' })),
    [all, avs, myPlace, scope, me && Math.round(me.latitude * 1e4), me && Math.round(me.longitude * 1e4), profile && profile.thumb, profile && profile.avatar]);
  useEffect(() => {
    const need = all.map((p) => p.u).filter((u) => u !== self && avs[u] === undefined).slice(0, 40);
    if (!need.length || !online) return;
    (async () => {
      try {
        const r = await api(`profiles?username=in.(${need.map(encodeURIComponent).join(',')})&select=username,avatar`);
        const j = r.ok ? await r.json() : [];
        const n = {};
        need.forEach((u) => { n[u] = ''; });
        (Array.isArray(j) ? j : []).forEach((x) => { if (x.avatar) n[x.username] = x.avatar; });
        setAvs((p) => ({ ...p, ...n }));
      } catch {}
    })();
  }, [all]);
  useEffect(() => { if (me && !myPlace) placeOf(me.latitude, me.longitude).then(setMyPlace); }, [!!me]);
  useEffect(() => {
    if (mode !== 'stories' || prefs.visible) return;
    AsyncStorage.getItem('@apexdrive_visasked').then((v) => {
      if (v) return;
      AsyncStorage.setItem('@apexdrive_visasked', '1').catch(() => {});
      AlertX.alert('Yakındakiler seni görsün mü?', 'Açarsan aynı ilçe/ildeki sürücüler seni Hikayeler çubuğunda ve haritada görür. Konumun yaklaşık (≈100 m) paylaşılır. Ayarlar\'dan istediğin zaman kapatabilirsin.', [{ text: 'Hayır', style: 'cancel' }, { text: 'Görünür ol', onPress: () => setPrefs({ ...prefs, visible: true }) }]);
    }).catch(() => {});
  }, [mode]);
  useEffect(() => {
    if (mode !== 'stories' || !online || !me || !active) return;
    const load = async () => {
      try {
        const b = `lat=gte.${me.latitude - 1.2}&lat=lte.${me.latitude + 1.2}&lon=gte.${me.longitude - 1.2}&lon=lte.${me.longitude + 1.2}`;
        const pr = await (await api(`presence?${b}&select=username,lat,lon,car`)).json();
        const st = await (await api(`stories?${b}&created_at=gte.${new Date(Date.now() - 864e5).toISOString()}&select=username,lat,lon,caption`)).json();
        const parse = (c) => { try { const j = JSON.parse(c); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
        const m = {};
        (Array.isArray(pr) ? pr : []).forEach((p) => { const j = parse(p.car); m[p.username] = { u: p.username, lat: p.lat, lon: p.lon, s: 0, loc: { d: j.d, c: j.c } }; });
        (Array.isArray(st) ? st : []).forEach((p) => { const loc = unpackCap(p.caption).loc; m[p.username] = { ...(m[p.username] || { u: p.username, lat: p.lat, lon: p.lon, loc }), s: 1, ...(loc ? { loc } : {}) }; });
        setAll(Object.values(m));
      } catch {}
    };
    load(); const id = setInterval(load, 30000); return () => clearInterval(id);
  }, [mode, !!me, active]);
  useEffect(() => { // konum izleme sadece harita sekmesi açıkken ve uygulama ön plandayken çalışır (pil)
    if (!active) return;
    let sub = null, alive = true;
    const stopW = () => { if (sub && sub.remove) sub.remove(); sub = null; };
    const startW = () => {
      if (sub || !alive) return;
      sub = {}; // başlatılıyor
      Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, distanceInterval: 10 }, (l) => setMe({ latitude: l.coords.latitude, longitude: l.coords.longitude, heading: l.coords.heading }))
        .then((x) => { if (alive && sub) sub = x; else x.remove(); }).catch(() => { sub = null; });
    };
    const as = AppState.addEventListener('change', (x) => { if (x === 'active') startW(); else stopW(); });
    if (AppState.currentState === 'active') startW();
    return () => { alive = false; stopW(); as.remove(); };
  }, [active]);
  useEffect(() => { if (me && !seen) { setSeen(true); onPan(me.latitude, me.longitude); } }, [me]);
  useEffect(() => { if (active) setSeen(false); }, [active]); // sekmeye her dönüşte ilk konumda bölge kontrolü ve haritayı konuma getirme eskisi gibi çalışsın
  return (
    <View style={s.map}>
      <LeafletMap style={s.map} active={active} meIcon={{ k: prefs.meIcon || 'dot', svg: meSvg(prefs.meIcon || 'dot', C.accent, profile && profile.car && profile.car.vtype) }} parks={mode === 'cells' ? mapParks : EMPTY} cmd={cmd} route={mode === 'cells' && on ? route : EMPTY} cells={mode === 'cells' ? cells : EMPTY} me={me} follow={on || !seen} grid={mode === 'cells'} sat={sat} people={mode === 'stories' ? people : EMPTY} onPerson={setPerson} />
      {mode === 'photos' && <PhotosView regions={regions} cur={region} openAdd={openAdd} addHere={addHere} delMedia={delMedia} />}
      <View style={s.seg}>
        {[['cells', 'Bölgelerim'], ['photos', 'Fotoğraflarım'], ['stories', 'Hikayeler']].map(([k, l]) => (
          <TouchableOpacity key={k} style={[s.segBtn, mode === k && s.segActive]} onPress={() => setMode(k)}>
            <Text style={[s.segText, mode === k && { color: C.text }]}>{l}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {mode === 'stories' && online && (
        <View style={s.nbBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, alignItems: 'center', paddingRight: 8 }}>
            {people.length === 0 && <Text style={[s.itemSub, { maxWidth: 230 }]}>Yakında kimse görünmüyor. Arkadaşların Ayarlar'dan "Yakındakilere görün"ü açmalı.</Text>}
            {people.map((p) => (
              <TouchableOpacity key={p.u} style={{ alignItems: 'center', width: 62 }} onPress={() => setPerson(p.u)}>
                <View style={[s.nbAv, { borderColor: p.s ? '#FF2D55' : C.accent }]}>{p.img ? <Image source={{ uri: p.img }} style={{ width: '100%', height: '100%' }} /> : <Text style={s.pLetter}>{p.u[0].toUpperCase()}</Text>}</View>
                <Text style={s.nbName} numberOfLines={1}>{p.u}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      )}
      {mode === 'stories' && (online ? (
        <View style={s.stBar}>
          <TouchableOpacity style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }} onPress={() => setMyst(true)}><Ionicons name="albums" size={22} color={C.accent} /><Text style={s.itemTitle}>Hikayelerim</Text></TouchableOpacity>
          <TouchableOpacity style={s.stAdd} onPress={() => (me ? setComposer(true) : AlertX.alert('Konum bulunamadı', 'Konum izni verip biraz bekle.'))}><Ionicons name="add" size={20} color="#06101F" /><Text style={s.btnText}>Ekle</Text></TouchableOpacity>
        </View>
      ) : <View style={s.terr}><Text style={s.itemSub}>Hikayeler için sunucu bağlantısı gerekli.</Text></View>)}
      {person && <PersonSheet u={person} me={profile} onClose={() => setPerson(null)} />}
      {myst && <MyStories me={profile} onClose={() => setMyst(false)} onAdd={() => { setMyst(false); setComposer(true); }} />}
      {composer && <StoryComposer me={profile} pos={me} onClose={() => setComposer(false)} />}
      {mode === 'cells' && <View ref={pbRef} collapsable={false} style={s.parkBtn}><TouchableOpacity style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }} onPress={openParks}><Ionicons name="car" size={22} color={parks.some((x) => x.p) ? '#0A84FF' : C.dim} /></TouchableOpacity></View>}
      {parkPop && <ParkPanel a={parkPop} items={parks} me={me} onClose={() => setParkPop(null)} onShow={(p) => { setParkPop(null); setCmd({ js: `map.setView([${p.latitude},${p.longitude}],17)`, k: Math.random() }); }} onSet={(vid) => { setParkPop(null); if (me) onParkSet(vid, me); else AlertX.alert('Konum bulunamadı', 'Konum izni verip biraz bekle.'); }} onOff={(it) => { setParkPop(null); onParkOff(it); }} />}
      {mode !== 'photos' && <TouchableOpacity style={s.locBtn} onPress={goMe}><Ionicons name="locate" size={22} color={C.text} /></TouchableOpacity>}
      {mode !== 'photos' && <TouchableOpacity style={s.satBtn} onPress={() => setSat(!sat)}><Ionicons name={sat ? 'map' : 'earth'} size={22} color={C.text} /></TouchableOpacity>}
      {region && mode !== 'photos' && mode !== 'stories' && (
        <TouchableOpacity style={s.chip} onPress={() => addHere(region.key, region.name)}>
          {region.photo ? <Image source={{ uri: region.photo }} style={s.thumb} /> : <View style={s.thumb} />}
          <View style={{ flex: 1 }}>
            <Text style={s.itemTitle}>{region.name}</Text>
            <Text style={s.itemSub}>Fotoğraf / video ekle</Text>
          </View>
        </TouchableOpacity>
      )}
      {mode === 'cells' && (
        <View style={s.terr}>
          <View style={s.tav}><Text style={s.tavT}>{name.slice(0, 2).toUpperCase()}</Text></View>
          <Text style={s.tname} numberOfLines={1}>{name.toUpperCase()}</Text>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={s.tkm}>{(cells.length * 2.598 * Math.pow(0.5 * Math.cos(((me?.latitude ?? 40) * Math.PI) / 180), 2)).toFixed(1)} km²</Text>
            <Text style={s.tsub}>{(totalKm || 0).toFixed(1)} km sürüldü · {cells.length} bölge</Text>
          </View>
        </View>
      )}
    </View>
  );
}

// Sekme gizliyken yeniden çizilmez (WebView bellekte kalır, ama boşuna iş yapmaz)
const MapTab = React.memo(MapTabInner, (a, b) => !a.active && !b.active);
const spColor = (v) => (v == null ? '#fff' : v < 50 ? '#4FD1C5' : v < 90 ? '#34C759' : v < 120 ? '#FF9500' : '#FF453A');
function RouteSvg({ route, w, h, rs = 0, color = '#fff' }) {
  if (!route || route.length < 2) return null;
  const k = Math.cos(route[0].latitude * Math.PI / 180);
  const step = Math.ceil(route.length / 300), pts = route.filter((_, i) => i % step === 0 || i === route.length - 1);
  const xs = pts.map((p) => p.longitude * k), ys = pts.map((p) => -p.latitude);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), dx = Math.max(...xs) - x0 || 1e-9, dy = Math.max(...ys) - y0 || 1e-9;
  const sc = Math.min((w - 24) / dx, (h - 24) / dy), ox = (w - dx * sc) / 2, oy = (h - dy * sc) / 2;
  const P = pts.map((_, i) => [ox + (xs[i] - x0) * sc, oy + (ys[i] - y0) * sc]);
  const d = (a) => a.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  const full = d(P), cm = { fill: 'none', strokeLinejoin: 'round', strokeLinecap: 'round' };
  let body;
  if (rs === 3) {
    const runs = []; let cur = [P[0]], c = spColor(pts[1].v);
    for (let i = 1; i < P.length; i++) { const kk = spColor(pts[i].v); if (kk !== c) { runs.push([cur, c]); cur = [P[i - 1]]; c = kk; } cur.push(P[i]); }
    runs.push([cur, c]);
    body = runs.map(([r, cc], i) => <Path key={i} d={d(r)} stroke={cc} strokeWidth={5} {...cm} />);
  } else if (rs === 1) {
    body = [<Path key="a" d={full} stroke={color} strokeWidth={16} opacity={0.18} {...cm} />, <Path key="b" d={full} stroke={color} strokeWidth={9} opacity={0.35} {...cm} />, <Path key="c" d={full} stroke="#fff" strokeWidth={3} {...cm} />];
  } else {
    body = <Path d={full} stroke={color} strokeWidth={rs === 4 ? 9 : 4} strokeDasharray={rs === 2 ? '10,8' : undefined} {...cm} />;
  }
  return (
    <Svg width={w} height={h}>
      {body}
      <Circle cx={P[0][0]} cy={P[0][1]} r={6} fill="#FF453A" />
      <Circle cx={P[P.length - 1][0]} cy={P[P.length - 1][1]} r={6} fill="#34C759" />
    </Svg>
  );
}

const Chips = ({ opts, val, onPick }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
    {opts.map(([l, v]) => <TouchableOpacity key={String(v)} style={[s.fpill, val === v && { backgroundColor: C.sel }]} onPress={() => onPick(v)}><Text style={s.navText}>{l}</Text></TouchableOpacity>)}
  </View>
);

const RATIOS = [['1:1', 1], ['3:4', 4 / 3], ['4:5', 1.25], ['9:16', 16 / 9], ['4:3', 0.75], ['16:9', 0.5625]];
const THEMES = ['#0B1F2E', '#2A1245', '#3A1010', '#10321F'];
const TCOLORS = ['#FFFFFF', '#6EC7C7', '#FFD60A', '#FF9500', '#FF453A', '#BF5AF2', '#34C759', '#0A84FF'];
const FONTS = [['Klasik', { fontWeight: '800' }], ['İtalik', { fontWeight: '800', fontStyle: 'italic' }], ['İnce', { fontWeight: '300' }], ['Mono', { fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace' }), fontWeight: '700' }], ['Serif', { fontFamily: Platform.select({ ios: 'Georgia', android: 'serif' }), fontWeight: '700' }]];
function ShareSheet({ t, onClose }) {
  const W = Dimensions.get('window').width - 40;
  const [bg, setBg] = useState(0), [photo, setPhoto] = useState(null), [layout, setLayout] = useState(0), [rs, setRs] = useState(0), [fi, setFi] = useState(0), [tc, setTc] = useState(TCOLORS[0]), [dim, setDim] = useState(1);
  const shot = useRef(null);
  const [tpl, setTpl] = useState(0), [scene, setScene] = useState(0), [gc, setGc] = useState(GCOL[0]), [names, setNames] = useState([]), [persp, setPersp] = useState(true), [ri, setRi] = useState(2);
  useEffect(() => {
    if (!t.route || t.route.length < 2) return;
    let live = true;
    (async () => {
      const out = [];
      for (const f of [0, 0.3, 0.55, 0.8, 1]) {
        try { const p = t.route[Math.round(f * (t.route.length - 1))]; const [a] = await Location.reverseGeocodeAsync({ latitude: p.latitude, longitude: p.longitude }); out.push(a ? a.city || a.subregion || a.district || a.region || '' : ''); } catch { out.push(''); }
      }
      if (live) setNames(out.map((n, i) => (n && n !== out[i - 1] ? n : '')));
    })();
    return () => { live = false; };
  }, []);
  const pickBg = async () => { try { const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 }); if (!r.canceled) setPhoto(r.assets[0].uri); } catch {} };
  const share = async () => {
    try { const uri = await captureRef(shot, { format: 'png', quality: 1 }); await Sharing.shareAsync(uri, { mimeType: 'image/png' }); }
    catch { AlertX.alert('Paylaşılamadı', 'Görsel oluşturulamadı, tekrar dene.'); }
  };
  const sendClub = async () => {
    if (!online) return AlertX.alert('Bağlantı yok', 'Kulübe göndermek için sunucu bağlantısı gerekli.');
    try {
      const m = await (await api(`club_members?username=eq.${encodeURIComponent(ME.user)}&select=club_id`)).json();
      const ids = Array.isArray(m) ? m.map((x) => x.club_id) : [];
      const cs = ids.length ? await (await api(`clubs?id=in.(${ids.join(',')})&select=id,name`)).json() : [];
      if (!Array.isArray(cs) || !cs.length) return AlertX.alert('Kulüp yok', 'Önce bir kulübe katılman gerekiyor.');
      const post = async (c) => {
        try {
          const b = await captureRef(shot, { format: 'jpg', quality: 0.8, result: 'base64', width: 900, height: Math.round((900 * cardH) / W) });
          const r = await api('club_posts', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ club_id: c.id, username: ME.user, body: '', kind: 'image', media: `data:image/jpeg;base64,${b}` }) });
          AlertX.alert(r.ok ? 'Gönderildi' : 'Gönderilemedi', r.ok ? `${c.name} sohbetine gönderildi.` : 'Tekrar dene.');
        } catch { AlertX.alert('Gönderilemedi', 'Görsel oluşturulamadı ya da bağlantı yok.'); }
      };
      if (cs.length === 1) return post(cs[0]);
      AlertX.alert('Hangi kulüp?', '', [...cs.slice(0, 6).map((c) => ({ text: c.name, onPress: () => post(c) })), { text: 'Vazgeç', style: 'cancel' }]);
    } catch { AlertX.alert('Gönderilemedi', 'Bağlantını kontrol et.'); }
  };
  const F = FONTS[fi][1];
  const rf = tpl < 2 && RATIOS[ri][1] < 1 ? 1.25 : RATIOS[ri][1], cardH = W * rf;
  const L = (k, v) => <View style={{ alignItems: 'center', marginBottom: 8 }}><Text style={[s.shL, F, { color: tc + 'CC', fontWeight: '400' }]}>{k}</Text><Text style={[s.shV, F, { color: tc }]}>{v}</Text></View>;
  const Sec = ({ children }) => <Text style={[s.itemSub, { alignSelf: 'flex-start', marginTop: 16 }]}>{children}</Text>;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, alignItems: 'center' }}>
          <View ref={shot} collapsable={false} style={{ width: W, height: cardH, borderRadius: 24, overflow: 'hidden', backgroundColor: THEMES[bg] }}>
            {tpl < 2 ? <RoadCard t={t} W={W} H={cardH} tpl={tpl} photo={photo} scene={scene} gc={gc} dim={dim} names={names} persp={persp} /> : (<>
            {photo && <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
            <View style={[StyleSheet.absoluteFill, { backgroundColor: photo ? `rgba(0,0,0,${[0, 0.35, 0.6][dim]})` : 'transparent', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 26 }]}>
              <View style={{ alignItems: 'center' }}>
                {L('Mesafe', `${t.dist < 10 ? t.dist.toFixed(1) : Math.round(t.dist)} km`)}
                {layout < 2 && cardH >= W * 0.8 && L('Süre', fmtDur(t.duration))}
                {layout === 1 && cardH >= W * 0.8 && L('Maks. hız', `${Math.round(t.max)} km/s`)}
                {layout === 1 && cardH >= W * 0.8 && L('Ort. hız', `${Math.round(Math.min(t.avg, t.max))} km/s`)}
              </View>
              <RouteSvg route={t.route} w={W - 60} h={cardH * (layout === 1 ? 0.3 : 0.42)} rs={rs} color={tc} />
              <Text style={[s.shBrand, F, { color: tc }]}>ApexDrive</Text>
            </View>
          </>)}
          </View>
          <Sec>Şablon</Sec>
          <View style={{ alignSelf: 'flex-start' }}><Chips opts={[['Yol 1', 0], ['Yol 2', 1], ['Klasik', 2]]} val={tpl} onPick={setTpl} /></View>
          <Sec>Oran</Sec>
          <View style={{ alignSelf: 'flex-start' }}><Chips opts={RATIOS.map(([l], i) => [l, i]).filter(([, i]) => tpl === 2 || RATIOS[i][1] >= 1)} val={rf === RATIOS[ri][1] ? ri : 2} onPick={setRi} /></View>
          {tpl < 2 && (
            <>
              <Sec>Arka plan</Sec>
              <View style={{ flexDirection: 'row', gap: 12, alignSelf: 'flex-start', marginTop: 8 }}>
                {['#C2692B', '#27507A'].map((c, i) => <TouchableOpacity key={c} onPress={() => { setScene(i); setPhoto(null); }} style={[s.dot, { backgroundColor: c, borderColor: !photo && scene === i ? C.accent : C.line }]} />)}
                <TouchableOpacity onPress={pickBg} style={[s.dot, { backgroundColor: C.card, borderColor: photo ? C.accent : C.line, alignItems: 'center', justifyContent: 'center' }]}><Ionicons name="image" size={20} color={C.text} /></TouchableOpacity>
              </View>
              <View style={{ alignSelf: 'flex-start' }}><Chips opts={[['Karartma yok', 0], ['Hafif', 1], ['Koyu', 2]]} val={dim} onPick={setDim} /></View>
              <Sec>Işık rengi</Sec>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignSelf: 'flex-start', marginTop: 8 }}>
                {GCOL.map((c) => <TouchableOpacity key={c} onPress={() => setGc(c)} style={[s.dot, { width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderColor: gc === c ? C.accent : C.line }]} />)}
              </View>
              <Sec>Yol efekti</Sec>
              <View style={{ alignSelf: 'flex-start' }}><Chips opts={[['Perspektif açık', true], ['Düz', false]]} val={persp} onPick={setPersp} /></View>
            </>
          )}
          {tpl === 2 && (<>
          <Sec>Arka plan</Sec>
          <View style={{ flexDirection: 'row', gap: 12, alignSelf: 'flex-start', marginTop: 8 }}>
            {THEMES.map((c, i) => <TouchableOpacity key={c} onPress={() => { setBg(i); setPhoto(null); }} style={[s.dot, { backgroundColor: c, borderColor: !photo && bg === i ? C.accent : C.line }]} />)}
            <TouchableOpacity onPress={pickBg} style={[s.dot, { backgroundColor: C.card, borderColor: photo ? C.accent : C.line, alignItems: 'center', justifyContent: 'center' }]}><Ionicons name="image" size={20} color={C.text} /></TouchableOpacity>
          </View>
          {photo && <View style={{ alignSelf: 'flex-start' }}><Chips opts={[['Karartma yok', 0], ['Hafif', 1], ['Koyu', 2]]} val={dim} onPick={setDim} /></View>}
          <Sec>Rota stili</Sec>
          <View style={{ alignSelf: 'flex-start' }}><Chips opts={['Düz', 'Neon', 'Kesikli', 'Hız renkli', 'Kalın'].map((l, i) => [l, i])} val={rs} onPick={setRs} /></View>
          <Sec>Yazı stili</Sec>
          <View style={{ alignSelf: 'flex-start' }}><Chips opts={FONTS.map(([l], i) => [l, i])} val={fi} onPick={setFi} /></View>
          <Sec>Yazı rengi</Sec>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignSelf: 'flex-start', marginTop: 8 }}>
            {TCOLORS.map((c) => <TouchableOpacity key={c} onPress={() => setTc(c)} style={[s.dot, { width: 36, height: 36, borderRadius: 18, backgroundColor: c, borderColor: tc === c ? C.accent : C.line }]} />)}
          </View>
          <Sec>Düzen</Sec>
          <View style={{ alignSelf: 'flex-start' }}><Chips opts={[['Klasik', 0], ['Detaylı', 1], ['Minimal', 2]]} val={layout} onPick={setLayout} /></View>
          </>)}
          <TouchableOpacity style={[s.btn, { marginTop: 24 }]} onPress={share}><Text style={s.btnText}>Paylaş</Text></TouchableOpacity>
          {online && <TouchableOpacity style={[s.btn, { backgroundColor: C.card, marginTop: 10 }]} onPress={sendClub}><Text style={[s.btnText, { color: C.accent }]}>Kulübe gönder</Text></TouchableOpacity>}
          <TouchableOpacity onPress={onClose}><Text style={{ color: C.accent, padding: 16 }}>Kapat</Text></TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// ---- Araç belgeleri ve hatırlatıcı ----
const DOCS = [['sigorta', 'Trafik Sigortası', 'shield-checkmark'], ['kasko', 'Kasko', 'car-sport'], ['vize', 'Muayene / Vize', 'document-text']];
const parseDate = (x) => { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(x || ''); if (!m) return null; const d = new Date(+m[3], +m[2] - 1, +m[1]); return d.getDate() === +m[1] && d.getMonth() === +m[2] - 1 ? d : null; };
const daysLeft = (d) => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((d - t) / 86400000); };
const GAS = ['Bugün gazlama yapmadık 🏁 Gazlamak ister misin?', 'Yollar seni bekliyor! Bugün bir tur atalım mı?', 'Bugün haritada yeni bölgeler seni bekliyor 🗺️', 'Bir sürüş yap, rekorlarını geliştir 🔥', 'Bugün gazlama yapmadık, ne dersin? 🏍️🚗'];
async function scheduleDaily(prefs, trips) {
  try {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(all.filter((n) => String(n.identifier).startsWith('gas-')).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
    if (!prefs.daily) return;
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Hatırlatmalar', importance: Notifications.AndroidImportance.HIGH });
    const drove = trips.some((t) => new Date(t.start).toDateString() === new Date().toDateString());
    const WIN = [[10, 13], [13.5, 17], [17.5, 21.5]];
    for (let i = 0; i < 5; i++) {
      const day = new Date(); day.setDate(day.getDate() + i);
      if (i === 0 && drove) continue;
      let seed = day.getFullYear() * 400 + day.getMonth() * 32 + day.getDate();
      const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
      for (let k = 0; k < 3; k++) {
        const h = WIN[k][0] + rnd() * (WIN[k][1] - WIN[k][0]), d = new Date(day);
        d.setHours(Math.floor(h), Math.floor((h % 1) * 60), 0, 0);
        if (d.getTime() <= Date.now()) continue;
        await Notifications.scheduleNotificationAsync({ identifier: `gas-${i}-${k}`, content: { title: 'ApexDrive', body: GAS[(day.getDate() + k) % GAS.length], data: { to: 'drive' } }, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: d } });
      }
    }
  } catch {}
}
async function scheduleReminders(by, rem, vehicles) {
  try {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(all.filter((n) => !/^(gas|ev|care)-/.test(String(n.identifier))).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
    const vs = vehicles || [], list = Object.entries(by || {}).filter(([vid, d]) => d && (!vs.length || vs.some((x) => x.id === vid)) && DOCS.some(([k]) => parseDate(d[k])));
    if (!list.length) return;
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Hatırlatmalar', importance: Notifications.AndroidImportance.HIGH });
    const many = vs.length > 1, cap = many ? 6 : 15;
    for (const [vid, docs] of list) {
      const v = vs.find((x) => x.id === vid), suffix = many && v ? ` (${v.brand} ${v.model})` : '';
      for (const [k, label0] of DOCS) {
        const label = label0 + suffix, d = parseDate(docs[k]);
        if (!d) continue;
        const offs = new Set([0]);
        for (let o = rem.start; o > 0; o -= rem.freq) offs.add(o);
        const times = [...offs].map((o) => { const t = new Date(d); t.setDate(t.getDate() - o); t.setHours(rem.hour, 0, 0, 0); return { t, o }; }).filter((x) => x.t.getTime() > Date.now()).sort((a, b) => a.t - b.t).slice(0, cap);
        for (const { t, o } of times) {
          await Notifications.scheduleNotificationAsync({ identifier: `veh-${vid}-${k}-${o}`, content: { title: `${label} hatırlatması`, body: o === 0 ? `${label} bugün bitiyor!` : `${label} bitişine ${o} gün kaldı.` }, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: t } });
        }
      }
    }
  } catch {}
}
// Bakım bildirimleri: tarihe bağlı olanlar zamanlanır; km'ye bağlı olanlar (1000 km kala ve geçince) bir kez gösterilir
async function scheduleCare(vehicles, trips) {
  try {
    const raw = await AsyncStorage.getItem(CARE), all = raw ? JSON.parse(raw) : {};
    const sched = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(sched.filter((n) => String(n.identifier).startsWith('care-')).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
    const sraw = await AsyncStorage.getItem(CARE + '_sent'), sent = sraw ? JSON.parse(sraw) : {}, vs = vehicles || [], jobs = [];
    for (const v of vs) {
      const d = all[v.id];
      if (!d || !d.maint || !d.maint.length) continue;
      const odo = odoOf(d, trips, v.id), suffix = vs.length > 1 ? ` (${v.brand} ${v.model})` : '';
      for (const m of d.maint) {
        const st = mStatus(m, odo), title = `${m.name}${suffix}`;
        const pl = planOf(m);
        if (pl != null || m.imo > 0) {
          const due = pl != null ? new Date(pl) : monthsLater(m.ldate, m.imo);
          for (const o of [30, 7, 0]) {
            const t = new Date(due); t.setDate(t.getDate() - o); t.setHours(9, 0, 0, 0);
            if (t.getTime() > Date.now()) jobs.push({ id: `care-${v.id}-${m.id}-${o}`, title, body: pl != null ? (o === 0 ? 'Planlanan bakım bugün.' : `Planlanan bakıma ${o} gün kaldı.`) : o === 0 ? 'Bakım zamanı bugün doluyor.' : `Bakım zamanına ${o} gün kaldı.`, date: t });
          }
        }
        if (st.kmLeft != null && st.kmLeft <= 1000) {
          const key = `${v.id}-${m.id}-${m.ldate}-${st.kmLeft <= 0 ? 'o' : 's'}`;
          if (!sent[key]) { sent[key] = 1; jobs.push({ id: `care-km-${key}`, title, body: st.kmLeft > 0 ? `Bakıma yaklaşık ${Math.round(st.kmLeft)} km kaldı.` : `Bakım kilometresi ${Math.round(-st.kmLeft)} km geçti.`, date: null }); }
        }
      }
    }
    if (!jobs.length) return;
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    for (const j of jobs) await Notifications.scheduleNotificationAsync({ identifier: j.id, content: { title: j.title, body: j.body }, trigger: j.date ? { type: Notifications.SchedulableTriggerInputTypes.DATE, date: j.date } : null });
    await AsyncStorage.setItem(CARE + '_sent', JSON.stringify(sent));
  } catch {}
}
// Ana ekran widget'ı: bu ayki km ve en yakın bakım. Veriyi yerel modüle yazar, modül widget'ı günceller
async function pushWidget(profile, trips) {
  try {
    if (!WG || !profile) return;
    const mk = monthKey(new Date()), km = trips.filter((t) => monthKey(new Date(t.start)) === mk).reduce((a, t) => a + t.dist, 0), vid = profile.vid || 'v0', car = profile.car;
    const raw = await AsyncStorage.getItem(CARE), d = (raw ? JSON.parse(raw) : {})[vid];
    const odo = odoOf(d, trips, vid);
    let worst = null;
    ((d && d.maint) || []).forEach((m) => {
      const st = mStatus(m, odo);
      if (st.kmLeft == null && st.daysLeft == null) return;
      const sc = Math.min(st.kmLeft != null ? st.kmLeft / 1000 : 99, st.daysLeft != null ? st.daysLeft / 30 : 99);
      if (!worst || sc < worst.sc) worst = { m, st, sc };
    });
    let care = 'Yaklaşan bakım yok', color = '#9A9AA3';
    if (worst) {
      const { m, st } = worst, byKm = st.kmLeft != null && (st.daysLeft == null || st.kmLeft / 1000 <= st.daysLeft / 30);
      const part = byKm ? (st.kmLeft > 0 ? `${Math.round(st.kmLeft)} km kaldı` : `${Math.round(-st.kmLeft)} km geçti`) : st.daysLeft > 0 ? `${st.daysLeft} gün kaldı` : `${-st.daysLeft} gün geçti`;
      care = `${m.name} · ${part}`; color = st.col;
    }
    WG.setData(`${km < 100 ? km.toFixed(1) : Math.round(km)} km`, car ? `${car.brand} ${car.model}` : '', care, color);
  } catch {}
}
const fmtD = (v) => { const x = v.replace(/\D/g, '').slice(0, 8); return x.length > 4 ? `${x.slice(0, 2)}.${x.slice(2, 4)}.${x.slice(4)}` : x.length > 2 ? `${x.slice(0, 2)}.${x.slice(2)}` : x; };

function AddVehicle({ onAdd, onClose, init }) {
  const [vt, setVt] = useState(init ? init.vtype || 'car' : 'car'), [fuel, setFuel] = useState(init ? init.fuel || '' : ''), [car, setCar] = useState(init ? { brand: init.brand, model: init.model, year: String(init.year), gen: init.gen || genFor(init.brand, init.model, init.year) } : { brand: '', model: '', year: '' }), [pick, setPick] = useState(null);
  const map = vt === 'moto' ? MOTO_MAP : CAR_MAP;
  const Field = ({ label, value, onPress, off }) => (
    <TouchableOpacity style={[s.input, off && { opacity: 0.4 }]} onPress={off ? undefined : onPress}><Text style={{ color: value ? C.text : C.dim, fontSize: 17 }}>{value || label}</Text></TouchableOpacity>
  );
  const ok = () => {
    if (!car.brand || !car.model || !car.year) return AlertX.alert('Eksik bilgi', 'Marka, model ve yılı seç.');
    onAdd({ brand: car.brand, model: car.model, year: +car.year, vtype: vt, gen: car.gen || '', fuel });
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>{init ? 'Aracı düzenle' : 'Araç ekle'}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <Chips opts={[['Araba', 'car'], ['Motor', 'moto']]} val={vt} onPick={(v) => { setVt(v); setCar({ brand: '', model: '', year: car.year }); }} />
          <Field label="Marka" value={car.brand} onPress={() => setPick('brand')} />
          <Field label="Model" value={car.model} off={!car.brand} onPress={() => setPick('model')} />
          <Field label="Yıl" value={car.year} onPress={() => setPick('year')} />
          {genList(car.brand, car.model).length > 0 && <Field label="Nesil (isteğe bağlı)" value={car.gen} onPress={() => setPick('gen')} />}
          <Text style={[s.itemSub, { marginTop: 14 }]}>Yakıt (isteğe bağlı)</Text>
          <Chips opts={FUELS.map((f) => [f, f])} val={fuel} onPick={(f) => setFuel(fuel === f ? '' : f)} />
          <TouchableOpacity style={s.btn} onPress={ok}><Text style={s.btnText}>{init ? 'Kaydet' : 'Ekle'}</Text></TouchableOpacity>
        </View>
      </View>
      {pick && (
        <Picker
          title={{ brand: 'Marka', model: 'Model', year: 'Yıl', gen: 'Nesil' }[pick]}
          options={pick === 'brand' ? Object.keys(map).sort((a, b) => a.localeCompare(b, 'tr')) : pick === 'model' ? map[car.brand] || [] : pick === 'gen' ? genList(car.brand, car.model).map(genText) : YEARS}
          onClose={() => setPick(null)}
          onPick={(v) => { setCar(nextCar(car, pick, v)); setPick(null); }}
        />
      )}
    </Modal>
  );
}
const SHORT = { sigorta: 'Sigorta', kasko: 'Kasko', vize: 'Vize' };
const FUELS = ['Benzin', 'Dizel', 'LPG', 'Hibrit', 'Elektrik'];
const putMaint = (d, rec) => ({ ...d, maint: d.maint.some((x) => x.id === rec.id) ? d.maint.map((x) => (x.id === rec.id ? { ...x, ...rec } : x)) : [...d.maint, rec] });
function MaintForm({ init, cat, odoNow, onSave, onClose }) {
  const kb = useKbd(), [pickName, setPickName] = useState(false);
  const [f, setF] = useState(init ? { name: init.name, ikm: init.ikm ? String(init.ikm) : '', imo: init.imo ? String(init.imo) : '', lkm: init.lkm != null ? String(Math.round(init.lkm)) : '', ldate: fmtOut(new Date(planOf(init) != null ? planOf(init) : init.ldate)) } : { name: '', ikm: '', imo: '', lkm: '', ldate: '', cost: '' });
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const fdd = f.ldate ? parseDate(f.ldate) : null, futureDate = !!fdd && fdd.getTime() > Date.now();
  const submit = () => {
    const name = f.name.trim(), ikm = toNum(f.ikm) || 0, imo = toNum(f.imo) || 0;
    if (!name) return AlertX.alert('Eksik bilgi', 'Bakımın adını yaz.');
    const lkm = toNum(f.lkm) ?? odoNow;
    if (!futureDate && ikm > 0 && lkm == null) return AlertX.alert('Kilometre gerekli', 'Önce garajdan "Kilometre" değerini gir ya da son yapıldığı kilometreyi yaz.');
    const ld = f.ldate ? parseDate(f.ldate) : new Date();
    if (!ld) return AlertX.alert('Geçersiz tarih', 'Tarihi GG.AA.YYYY olarak yaz.');
    const plan = ld.getTime() > Date.now();
    onSave({ id: init ? init.id : 'm' + Date.now(), name, ikm, imo, lkm: lkm ?? null, ...(plan ? { plan: ld.getTime(), ldate: init && init.ldate <= Date.now() ? init.ldate : Date.now() } : { plan: null, ldate: ld.getTime() }), ...(init ? {} : { cat, hist: !plan && toNum(f.cost) > 0 ? [{ t: ld.getTime(), cost: toNum(f.cost) }] : [] }) });
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end', paddingBottom: kb }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '90%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>{init ? 'Bakımı düzenle' : 'Bakım ekle'}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <TouchableOpacity style={[s.input, { marginTop: 4 }]} onPress={() => setPickName(true)}><Text style={{ color: f.name ? C.text : C.dim, fontSize: 17 }}>{f.name || 'Bakım adı'}</Text></TouchableOpacity>
            <TextInput style={[s.input, { marginTop: 10 }]} value={f.ikm} onChangeText={(v) => set('ikm', v.replace(/\D/g, ''))} placeholder="Kaç km'de bir? (boş bırakabilirsin)" placeholderTextColor={C.dim} keyboardType="number-pad" />
            <TextInput style={[s.input, { marginTop: 10 }]} value={f.imo} onChangeText={(v) => set('imo', v.replace(/\D/g, ''))} placeholder="Kaç ayda bir? (boş bırakabilirsin)" placeholderTextColor={C.dim} keyboardType="number-pad" />
            <TextInput style={[s.input, { marginTop: 10 }]} value={f.lkm} onChangeText={(v) => set('lkm', v.replace(/\D/g, ''))} placeholder={`Son yapıldığı km (boşsa ${odoNow != null ? Math.round(odoNow) : '—'})`} placeholderTextColor={C.dim} keyboardType="number-pad" />
            <TextInput style={[s.input, { marginTop: 10 }]} value={f.ldate} onChangeText={(v) => set('ldate', fmtD(v))} placeholder="Tarih (yapıldıysa son yapılan, ileri tarihse planlanan)" placeholderTextColor={C.dim} keyboardType="number-pad" maxLength={10} />
            {!init && !futureDate && <TextInput style={[s.input, { marginTop: 10 }]} value={f.cost} onChangeText={(v) => set('cost', v)} placeholder="Tutar (₺, isteğe bağlı)" placeholderTextColor={C.dim} keyboardType="decimal-pad" />}
            {futureDate && <Text style={[s.itemSub, { marginTop: 10 }]}>İleri tarih seçtin: bakım "planlandı" olarak eklenir. Yapıldığında "Yapıldı" diyerek tutarı girersin.</Text>}
            <TouchableOpacity style={s.btn} onPress={submit}><Text style={s.btnText}>Kaydet</Text></TouchableOpacity>
          </ScrollView>
        </View>
      </View>
      {pickName && <Picker title="Bakım adı" options={MAINT_TPL.filter((x) => !cat || x[3] === cat).map((x) => x[0])} onClose={() => setPickName(false)} onPick={(v) => { const i = MAINT_TPL.findIndex((x) => x[0] === v); setF((p) => ({ ...p, name: v, ...(i >= 0 && !init ? { ikm: MAINT_TPL[i][1] ? String(MAINT_TPL[i][1]) : '', imo: MAINT_TPL[i][2] ? String(MAINT_TPL[i][2]) : '' } : {}) })); setPickName(false); }} />}
    </Modal>
  );
}
// Kilometre tahmini: son girilen değer + o tarihten beri bu araçla kaydedilen sürüşler (eski kayıtlarda tarih yoksa toplam mesafe farkı)
const odoOf = (d, trips, vid) => {
  if (!d || !d.odo) return null;
  const o = d.odo, ts = tripsOf(trips, vid);
  if (o.t == null) return o.km + Math.max(0, totals(ts).dist - o.at);
  // Girişten sonra başlayan sürüşler tam sayılır; giriş sırasında süren sürüşün yalnızca girişten sonraki kısmı (süreye oranlayarak) sayılır
  return o.km + ts.reduce((a, x) => {
    const end = x.start + (x.duration || 0) * 1000;
    if (end <= o.t) return a;
    return a + (x.dist || 0) * (x.start >= o.t ? 1 : (end - o.t) / Math.max(1, end - x.start));
  }, 0);
};
const doneMaint = (d, m, odo, cost) => ({ ...d, maint: d.maint.map((x) => (x.id === m.id ? { ...x, lkm: odo ?? x.lkm, ldate: Date.now(), plan: null, ...(cost > 0 ? { hist: [...(x.hist || []), { t: Date.now(), cost }] } : {}) } : x)) });
const nextMaint = (d, odo) => {
  let w = null;
  ((d && d.maint) || []).forEach((m) => {
    const st = mStatus(m, odo);
    if (st.kmLeft == null && st.daysLeft == null) return;
    const sc = Math.min(st.kmLeft != null ? st.kmLeft / 1000 : 99, st.daysLeft != null ? st.daysLeft / 30 : 99);
    if (!w || sc < w.sc) w = { m, st, sc };
  });
  return w;
};
const maintParts = (st) => st.plan ? `Planlandı · ${st.daysLeft > 0 ? `${st.daysLeft} gün kaldı` : st.daysLeft === 0 ? 'bugün' : `${-st.daysLeft} gün geçti`}` : [st.kmLeft != null ? (st.kmLeft > 0 ? `${Math.round(st.kmLeft)} km kaldı` : `${Math.round(-st.kmLeft)} km geçti`) : null, st.daysLeft != null ? (st.daysLeft > 0 ? `${st.daysLeft} gün kaldı` : `${-st.daysLeft} gün geçti`) : null].filter(Boolean).join(' · ');
const maintFrac = (m, st) => {
  if (st.plan) return Math.max(0, Math.min(1, st.daysLeft / 30));
  const f = [];
  if (st.kmLeft != null && m.ikm > 0) f.push(st.kmLeft / m.ikm);
  if (st.daysLeft != null && m.imo > 0) f.push(st.daysLeft / (m.imo * 30.4));
  return f.length ? Math.max(0, Math.min(1, Math.min(...f))) : 0;
};
const consOf = (d, v) => {
  const fl = [...(d.fuel || [])].sort((a, b) => a.t - b.t), fulls = fl.filter((f) => f.full && f.km != null);
  if (fulls.length >= 2) {
    const a = fulls[0], b = fulls[fulls.length - 1], dist = b.km - a.km;
    if (dist > 0) return (fl.filter((f) => f.t > a.t && f.t <= b.t).reduce((x, f) => x + f.liters, 0) / dist) * 100;
  }
  if (d.cfg && d.cfg.cons != null) return d.cfg.cons;
  const df = fuelDefaults(v);
  return df ? df.cons : null;
};
const fuelRates = (d, v) => {
  if (!d || !v || v.fuel === 'Elektrik') return null;
  const lf = [...(d.fuel || [])].sort((a, b) => b.t - a.t).find((f) => f.liters > 0 && f.price > 0), cons = consOf(d, v);
  const price = d.cfg && d.cfg.price != null ? d.cfg.price : lf ? lf.price / lf.liters : null;
  return cons != null && price != null ? { cons, price } : null;
};
function Gauge({ frac, col, plus }) {
  const L = Math.PI * 47, p = 'M 8 58 A 47 47 0 0 1 102 58';
  return (
    <View style={{ width: 110, height: 66, alignItems: 'center', justifyContent: 'flex-end' }}>
      <Svg width={110} height={66} style={StyleSheet.absoluteFill}>
        <Path d={p} stroke={C.line} strokeWidth={9} strokeLinecap="round" fill="none" {...(plus ? { strokeDasharray: '2 7' } : {})} />
        {!plus && <Path d={p} stroke={col} strokeWidth={9} strokeLinecap="round" fill="none" strokeDasharray={`${Math.max(0.1, L * frac)} ${L}`} />}
      </Svg>
      <Ionicons name={plus ? 'add' : 'construct-outline'} size={26} color={plus ? C.text : col} style={{ marginBottom: 2 }} />
    </View>
  );
}
function OdoSheet({ init, info, onSave, onClose }) {
  const kb = useKbd(), [v, setV] = useState(init != null ? String(Math.round(init)) : '');
  const ok = () => { const x = toNum(v); if (x == null || x < 0) return AlertX.alert('Geçersiz değer', 'Aracın kilometre saatindeki değeri yaz.'); onSave(x); };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end', paddingBottom: kb }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>Güncel kilometre</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>Aracın kilometre saatindeki değeri yaz. Sonrası sürüşlerinle kendiliğinden güncellenir.</Text>
          {!!info && <Text style={[s.itemSub, { marginTop: 6 }]}>{info}</Text>}
          <TextInput style={s.input} value={v} onChangeText={(t) => setV(t.replace(/\D/g, ''))} placeholder="Kilometre" placeholderTextColor={C.dim} keyboardType="number-pad" autoFocus />
          <TouchableOpacity style={s.btn} onPress={ok}><Text style={s.btnText}>Kaydet</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
function MaintSheet({ m, st, onDone, onEdit, onDelete, onClose }) {
  const status = st.plan ? (st.daysLeft < 0 ? 'Planlanan tarih geçti' : 'Planlandı') : st.col === '#FF453A' ? 'Gecikti' : st.col === C.warn ? 'Yaklaşıyor' : 'Yolunda';
  const due = planOf(m) != null ? fmtOut(new Date(planOf(m))) : m.imo > 0 ? fmtOut(monthsLater(m.ldate, m.imo)) : '—', target = m.ikm > 0 && m.lkm != null ? `${Math.round(m.lkm + m.ikm).toLocaleString('tr-TR')} km` : '—';
  const Row = ({ l, v, c }) => <View style={{ marginTop: 14 }}><Text style={s.itemSub}>{l}</Text><Text style={{ color: c || C.text, fontSize: 20, marginTop: 2 }}>{v}</Text></View>;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 28 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={[s.title, { fontSize: 26, marginBottom: 0, flex: 1 }]} numberOfLines={1}>{m.name}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Text style={[s.itemSub, { color: C.text, marginTop: 10 }]}>Bakım planı</Text>
          <Row l="Durum" v={status} c={st.col} />
          <Row l="Tarih" v={due} />
          <Row l="Hedef sayaç" v={target} />
          <Row l="Son yapılan" v={planOf(m) != null ? 'Henüz yapılmadı' : `${fmtOut(new Date(m.ldate))}${m.lkm != null ? ` · ${Math.round(m.lkm).toLocaleString('tr-TR')} km` : ''}`} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 24 }}>
            <TouchableOpacity style={[s.btn, { flex: 1, marginTop: 0, width: undefined, flexDirection: 'row', justifyContent: 'center', gap: 8 }]} onPress={onDone}><Ionicons name="checkmark" size={20} color="#06101F" /><Text style={s.btnText}>Bakımı tamamla</Text></TouchableOpacity>
            <TouchableOpacity style={{ padding: 10 }} onPress={onEdit}><Text style={{ color: C.accent, fontWeight: '700', fontSize: 16 }}>Düzenle</Text></TouchableOpacity>
            <TouchableOpacity style={{ padding: 10 }} onPress={onDelete}><Text style={{ color: C.accent, fontWeight: '700', fontSize: 16 }}>Sil</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}
function DocsSheet({ docs, setDocs, rem, setRem, onClose }) {
  const setStart = (k, v) => { const d = parseDate(v), y = docs['yr_' + k] || DEFY[k]; setDocs({ ...docs, ['st_' + k]: v, [k]: d ? fmtOut(addYears(d, y)) : '' }); };
  const setYears = (k, y) => { const d = parseDate(docs['st_' + k]); setDocs({ ...docs, ['yr_' + k]: y, ...(d ? { [k]: fmtOut(addYears(d, y)) } : {}) }); };
  const test = async () => {
    const p = await Notifications.requestPermissionsAsync();
    if (!p.granted) return AlertX.alert('Bildirim izni kapalı', 'Telefon ayarlarından ApexDrive bildirimlerine izin ver.');
    await Notifications.scheduleNotificationAsync({ content: { title: 'ApexDrive', body: 'Hatırlatıcılar çalışıyor 👍' }, trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5 } });
    AlertX.alert('Gönderildi', '5 saniye içinde bildirim gelecek.');
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '92%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>Vadeler</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <ScrollView keyboardShouldPersistTaps="handled">
            {DOCS.map(([k, label, icon]) => {
              const d = parseDate(docs[k]), left = d ? daysLeft(d) : null;
              const col = left == null ? C.dim : left <= 7 ? '#FF453A' : left <= 30 ? C.warn : '#34C759';
              return (
                <View key={k} style={[s.card, { marginBottom: 12, flexBasis: undefined }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Ionicons name={icon} size={24} color={col} />
                    <Text style={[s.itemTitle, { flex: 1 }]}>{label}</Text>
                    {left != null && <Text style={{ color: col, fontWeight: '700' }}>{left < 0 ? `${-left} gün geçti` : left === 0 ? 'Bugün bitiyor' : `${left} gün kaldı`}</Text>}
                  </View>
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                    <TextInput style={[s.input, { flex: 1, marginTop: 0 }]} value={docs['st_' + k] || ''} onChangeText={(v) => setStart(k, fmtD(v))} placeholder="Tarih GG.AA.YYYY" placeholderTextColor={C.dim} keyboardType="number-pad" maxLength={10} />
                    <TextInput style={[s.input, { width: 110, marginTop: 0 }]} value={docs['amt_' + k] || ''} onChangeText={(v) => setDocs({ ...docs, ['amt_' + k]: v })} placeholder="Tutar ₺" placeholderTextColor={C.dim} keyboardType="decimal-pad" />
                  </View>
                  <Chips opts={[['1 yıl', 1], ['2 yıl', 2], ['3 yıl', 3]]} val={docs['yr_' + k] || DEFY[k]} onPick={(y) => setYears(k, y)} />
                  {!!docs[k] && <Text style={[s.itemSub, { marginTop: 10 }]}>Bitiş: <Text style={{ color: C.text, fontWeight: '700' }}>{docs[k]}</Text></Text>}
                </View>
              );
            })}
            <Text style={s.sec}>Hatırlatma</Text>
            <View style={[s.card, { flexBasis: undefined }]}>
              <Text style={[s.cLabel, { marginTop: 12 }]}>Ne zaman başlasın?</Text>
              <Chips opts={[['60 gün önce', 60], ['30 gün önce', 30], ['15 gün önce', 15], ['7 gün önce', 7], ['3 gün önce', 3]]} val={rem.start} onPick={(v) => setRem({ ...rem, start: v })} />
              <Text style={[s.cLabel, { marginTop: 14 }]}>Ne sıklıkla?</Text>
              <Chips opts={[['Her gün', 1], ['3 günde bir', 3], ['Haftada bir', 7], ['Sadece bir kez', 999]]} val={rem.freq} onPick={(v) => setRem({ ...rem, freq: v })} />
              <Text style={[s.cLabel, { marginTop: 14 }]}>Saat kaçta?</Text>
              <Chips opts={[8, 9, 12, 18, 20].map((h) => [`${String(h).padStart(2, '0')}:00`, h])} val={rem.hour} onPick={(v) => setRem({ ...rem, hour: v })} />
            </View>
            <TouchableOpacity style={[s.btn, { backgroundColor: C.card }]} onPress={test}><Text style={[s.btnText, { color: C.accent }]}>Test bildirimi gönder</Text></TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
const WS_CATS = [
  ['motor', 'Motor ve bakım', 'Motor yağı · Yağ filtresi', 'engine', '#8FB4D9', true],
  ['lastik', 'Jant ve lastik', 'Lastik seti ekle', 'tire', '#B8C4D0', true],
  ['fren', 'Fren sistemi', 'Ön balata · Arka balata', 'car-brake-abs', '#E5575A', true],
  ['elektrik', 'Elektrik', 'Akü · Far', 'car-battery', '#4FA3FF', false],
  ['susp', 'Süspansiyon', 'Amortisör · Yay', 'sine-wave', '#FFB02E', true],
  ['sanziman', 'Şanzıman', 'Şanzıman yağı · Debriyaj', 'car-shift-pattern', '#C0C7D1', false],
  ['klima', 'Klima ve soğutma', 'Radyatör · Antifriz', 'fan', '#4FD1C5', false],
  ['servis', 'Servis ve onarım', 'Periyodik bakım · Genel kontrol', 'tools', '#FF9500', false],
];
const WS_OTHER = ['diger', 'Diğer', 'Bu bölümlerin dışındakiler', 'dots-horizontal-circle-outline', '#9A9AA3', true];
// Kategori kaydedilmemiş eski kayıtlar adından tahmin edilir
const catGuess = (name) => {
  const n = String(name || '').toLocaleLowerCase('tr'), has = (...a) => a.some((x) => n.includes(x));
  if (has('lastik', 'jant', 'balans', 'rot ')) return 'lastik';
  if (has('fren', 'balata', 'disk')) return 'fren';
  if (has('akü', 'far ', 'ampul', 'alternatör', 'marş', 'bobin')) return 'elektrik';
  if (has('amortisör', 'yay', 'rotil', 'burç', 'süspansiyon', 'salıncak', 'düzen')) return 'susp';
  if (has('şanzıman', 'debriyaj', 'vites')) return 'sanziman';
  if (has('klima', 'radyatör', 'antifriz', 'soğutma', 'polen')) return 'klima';
  if (has('periyodik', 'servis', 'genel kontrol')) return 'servis';
  if (has('motor', 'yağ', 'filtre', 'triger', 'buji', 'egzoz', 'turbo', 'enjektör', 'yakıt')) return 'motor';
  return 'diger';
};
const catOf = (x) => x.cat || catGuess(x.name);
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
function CostSheet({ name, onDone, onClose }) {
  const kb = useKbd(), [v, setV] = useState('');
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end', paddingBottom: kb }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>Bakımı tamamla</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>{name} bugüne çekilir, sonraki bakım için sayaç yeniden başlar. Ödediğin tutarı yazarsan Analiz'e eklenir.</Text>
          <TextInput style={s.input} value={v} onChangeText={setV} placeholder="Tutar (₺, isteğe bağlı)" placeholderTextColor={C.dim} keyboardType="decimal-pad" />
          <TouchableOpacity style={s.btn} onPress={() => onDone(toNum(v) || 0)}><Text style={s.btnText}>Tamamla</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
function WorkshopScreen({ d, name, odoNow, onSave, onClose }) {
  const [cat, setCat] = useState(null), [mf, setMf] = useState(null), [xf, setXf] = useState(null), [costFor, setCostFor] = useState(null), [view, setView] = useState(null), [wtab, setWtab] = useState('maint'), kb = useKbd();
  const maint = d.maint || [], mods = d.mods || [], info = cat === 'diger' ? WS_OTHER : WS_CATS.find((c) => c[0] === cat);
  const setX = (k, v) => setXf((f) => ({ ...f, [k]: v }));
  const delItem = (kind, x) => AlertX.alert('Kayıt silinsin mi?', x.name, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => { (x.photos || []).forEach((u) => FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {})); onSave({ ...d, [kind]: d[kind].filter((y) => y.id !== x.id) }); } }]);
  const addPhoto = async (m) => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsMultipleSelection: true, selectionLimit: 5 });
      if (r.canceled) return;
      const added = [];
      for (const a of r.assets) { const to = FileSystem.documentDirectory + `care_${Date.now()}_${added.length}.jpg`; await FileSystem.copyAsync({ from: a.uri, to }); added.push(to); }
      onSave({ ...d, maint: maint.map((x) => (x.id === m.id ? { ...x, photos: [...(x.photos || []), ...added] } : x)) });
    } catch { AlertX.alert('Fotoğraf eklenemedi', 'Galeri iznini kontrol et.'); }
  };
  const delPhoto = (m, u) => { onSave({ ...d, maint: maint.map((x) => (x.id === m.id ? { ...x, photos: (x.photos || []).filter((p) => p !== u) } : x)) }); FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {}); };
  const submitMod = () => {
    const nm = xf.name.trim(), ld = xf.date ? parseDate(xf.date) : new Date();
    if (!nm) return AlertX.alert('Eksik bilgi', 'Modifiyenin adını yaz.');
    if (!ld) return AlertX.alert('Geçersiz tarih', 'Tarihi GG.AA.YYYY olarak yaz.');
    if (xf.date) ld.setHours(12, 0, 0, 0);
    const rec = { id: xf.id || 'x' + Date.now(), name: nm, cost: toNum(xf.cost) || 0, t: ld.getTime(), note: xf.note.trim(), cat: xf.cat };
    onSave({ ...d, mods: xf.id ? mods.map((y) => (y.id === xf.id ? { ...y, ...rec } : y)) : [...mods, rec] });
    setXf(null);
  };
  const card = ([k, t, sub, ic, col], w, wide) => {
    const mm = maint.filter((x) => catOf(x) === k), xx = mods.filter((x) => catOf(x) === k);
    let worst = null;
    mm.forEach((m) => { const c = mStatus(m, odoNow); if (c.kmLeft == null && c.daysLeft == null) return; if (c.col !== '#34C759' && worst !== '#FF453A') worst = c.col; });
    const line = mm.length || xx.length ? [mm.length ? `${mm.length} bakım` : null, xx.length ? `${xx.length} modifiye` : null].filter(Boolean).join(' · ') : sub;
    const title = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Text style={[s.itemTitle, { fontSize: 16, fontWeight: '800', flexShrink: 1 }]} numberOfLines={1}>{t}</Text>{!!worst && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: worst }} />}</View>;
    return (
      <TouchableOpacity key={k} onPress={() => { setCat(k); setWtab('maint'); }} style={[{ width: w, backgroundColor: C.card, borderRadius: 22, borderWidth: 1, borderColor: C.line, padding: 14 }, wide ? { flexDirection: 'row', alignItems: 'center', gap: 14 } : { minHeight: 150, justifyContent: 'space-between' }]}>
        {wide ? (<>
          <MaterialCommunityIcons name={ic} size={36} color={col} />
          <View style={{ flex: 1 }}>{title}<Text style={s.itemSub} numberOfLines={1}>{line}</Text></View>
          <Ionicons name="chevron-forward" size={18} color={C.dim} />
        </>) : (<>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>{ICONS[k] ? <Ico k={k} w={92} h={64} /> : <MaterialCommunityIcons name={ic} size={58} color={col} />}<Ionicons name="chevron-forward" size={18} color={C.dim} /></View>
          <View>{title}<Text style={s.itemSub} numberOfLines={2}>{line}</Text></View>
        </>)}
      </TouchableOpacity>
    );
  };
  const maintItem = (m) => {
    const st = mStatus(m, odoNow);
    return (
      <View key={m.id} style={[s.item, { borderLeftWidth: 4, borderLeftColor: st.col }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}><Text style={s.itemTitle}>{m.name}</Text><Text style={[s.itemSub, { color: st.col, fontWeight: '700' }]}>{maintParts(st) || 'Takip ediliyor'}</Text></View>
          <TouchableOpacity onPress={() => setMf(m)} style={{ padding: 8 }}><Ionicons name="create-outline" size={20} color={C.dim} /></TouchableOpacity>
          <TouchableOpacity onPress={() => delItem('maint', m)} style={{ padding: 8 }}><Ionicons name="trash-outline" size={20} color={C.dim} /></TouchableOpacity>
        </View>
        {planOf(m) != null ? <Text style={[s.itemSub, { color: st.col }]}>Planlanan tarih: {fmtOut(new Date(planOf(m)))}</Text> : <Text style={s.itemSub}>Son yapılan: {fmtOut(new Date(m.ldate))}{m.lkm != null ? ` · ${Math.round(m.lkm).toLocaleString('tr-TR')} km` : ''}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
          <TouchableOpacity style={s.fpill} onPress={() => setCostFor(m)}><Ionicons name="checkmark-circle" size={16} color={C.text} /><Text style={s.navText}>Yapıldı</Text></TouchableOpacity>
          <TouchableOpacity style={s.fpill} onPress={() => addPhoto(m)}><Ionicons name="camera-outline" size={16} color={C.text} /><Text style={s.navText}>Fatura / fiş</Text></TouchableOpacity>
        </View>
        {(m.photos || []).length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {m.photos.map((u, i) => <TouchableOpacity key={u} onPress={() => setView({ id: m.id, i })}><Image source={{ uri: u }} style={{ width: 54, height: 54, borderRadius: 10 }} /></TouchableOpacity>)}
          </View>
        )}
      </View>
    );
  };
  const modItem = (x) => (
    <View key={x.id} style={[s.item, { flexDirection: 'row', alignItems: 'center' }]}>
      <View style={{ flex: 1 }}>
        <Text style={s.itemTitle}>{x.name}</Text>
        <Text style={s.itemSub}>{fmtOut(new Date(x.t))}{x.cost ? ` · ${fmtMoney(x.cost)}` : ''}</Text>
        {!!x.note && <Text style={[s.itemSub, { color: C.text }]}>{x.note}</Text>}
      </View>
      <TouchableOpacity onPress={() => setXf({ id: x.id, name: x.name, cost: x.cost ? String(x.cost) : '', date: fmtOut(new Date(x.t)), note: x.note || '', cat: catOf(x) })} style={{ padding: 8 }}><Ionicons name="create-outline" size={20} color={C.dim} /></TouchableOpacity>
      <TouchableOpacity onPress={() => delItem('mods', x)} style={{ padding: 8 }}><Ionicons name="trash-outline" size={20} color={C.dim} /></TouchableOpacity>
    </View>
  );
  const mm = cat ? maint.filter((x) => catOf(x) === cat) : [], xx = cat ? mods.filter((x) => catOf(x) === cat).sort((a, b) => b.t - a.t) : [];
  const spent = mm.reduce((a, m) => a + (m.hist || []).reduce((b, h) => b + h.cost, 0), 0) + xx.reduce((a, x) => a + (x.cost || 0), 0);
  const ab = { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 18, paddingVertical: 15 };
  return (
    <Modal visible animationType="slide" onRequestClose={() => (cat ? setCat(null) : onClose())}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
              {!!cat && <TouchableOpacity onPress={() => setCat(null)} style={{ padding: 6, marginRight: 4 }}><Ionicons name="chevron-back" size={28} color={C.accent} /></TouchableOpacity>}
              <Text style={[s.title, { marginBottom: 0, flexShrink: 1 }]} numberOfLines={1}>{cat ? info[1] : 'Atölye'}</Text>
            </View>
            <TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity>
          </View>
          <Text style={s.itemSub}>{name}</Text>
          {!cat && (
            <View style={{ marginTop: 16 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{WS_CATS.map((c) => card(c, '48%'))}</View>
              <View style={{ marginTop: 12 }}>{card(WS_OTHER, '100%', true)}</View>
            </View>
          )}
          {!!cat && (
            <View>
              <View style={{ marginTop: 16, backgroundColor: C.card, borderRadius: 26, borderWidth: 1, borderColor: C.line, padding: 16 }}>
                <View style={{ height: 170, alignItems: 'center', justifyContent: 'center' }}>
                  {ICONS[cat] ? <Ico k={cat} w={270} h={170} /> : <MaterialCommunityIcons name={info[3]} size={110} color={info[4]} />}
                </View>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  {info[5] && <TouchableOpacity style={[ab, { flex: 1, backgroundColor: C.sel }]} onPress={() => setXf({ name: '', cost: '', date: '', note: '', cat })}><Ionicons name="add" size={20} color={C.accent} /><Text style={[s.navText, { color: C.accent, fontWeight: '700' }]}>Modifiye ekle</Text></TouchableOpacity>}
                  <TouchableOpacity style={[ab, { flex: info[5] ? 1.4 : 1, backgroundColor: C.accent }]} onPress={() => setMf({})}><Ionicons name="add" size={22} color="#06101F" /><Text style={s.btnText}>Bakım ekle</Text></TouchableOpacity>
                </View>
              </View>
              {spent > 0 && <Text style={[s.itemTitle, { marginTop: 14 }]}>Toplam harcama: {fmtMoney(spent)}</Text>}
              {(info[5] || xx.length > 0) && (
                <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: C.line, marginTop: 16 }}>
                  {[['maint', 'construct-outline', `Bakım (${mm.length})`], ['mods', 'options-outline', `Modifiye (${xx.length})`]].map(([k, ic, l]) => (
                    <TouchableOpacity key={k} onPress={() => setWtab(k)} style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, paddingVertical: 12, borderBottomWidth: 2, marginBottom: -1, borderBottomColor: wtab === k ? C.accent : 'transparent' }}>
                      <Ionicons name={ic} size={20} color={wtab === k ? C.accent : C.dim} /><Text style={{ color: wtab === k ? C.accent : C.dim, fontWeight: '700' }}>{l}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
              <View style={{ marginTop: 14 }}>
                {wtab === 'maint' || !(info[5] || xx.length > 0) ? (<>
                  {mm.length === 0 && <Text style={s.hint}>Henüz bakım eklemedin.</Text>}
                  {mm.map(maintItem)}
                </>) : (<>
                  {xx.length === 0 && <Text style={s.hint}>Henüz modifiye eklemedin.</Text>}
                  {xx.map(modItem)}
                </>)}
              </View>
            </View>
          )}
        </ScrollView>
        {mf && <MaintForm init={mf.id ? mf : null} cat={cat} odoNow={odoNow} onSave={(rec) => { onSave(putMaint({ ...d, maint }, rec)); setMf(null); }} onClose={() => setMf(null)} />}
        {costFor && <CostSheet name={costFor.name} onDone={(c) => { onSave(doneMaint({ ...d, maint }, costFor, odoNow, c)); setCostFor(null); }} onClose={() => setCostFor(null)} />}
        {view && (() => { const vm = maint.find((x) => x.id === view.id); return vm ? <Gallery items={(vm.photos || []).map((u) => ({ key: u, uri: u }))} start={view.i} onClose={() => setView(null)} onDelete={(u) => AlertX.alert('Silinsin mi?', 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => delPhoto(vm, u) }])} /> : null; })()}
        {xf && (
          <Modal visible transparent animationType="slide" onRequestClose={() => setXf(null)}>
            <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end', paddingBottom: kb }}>
              <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>{xf.id ? 'Modifiyeyi düzenle' : 'Modifiye ekle'}</Text><TouchableOpacity onPress={() => setXf(null)}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
                <TextInput style={[s.input, { marginTop: 4 }]} value={xf.name} onChangeText={(v) => setX('name', v)} placeholder="Ne takıldı? (örn. 18 inç jant)" placeholderTextColor={C.dim} maxLength={60} />
                <TextInput style={[s.input, { marginTop: 10 }]} value={xf.cost} onChangeText={(v) => setX('cost', v)} placeholder="Tutar (₺, isteğe bağlı)" placeholderTextColor={C.dim} keyboardType="decimal-pad" />
                <TextInput style={[s.input, { marginTop: 10 }]} value={xf.date} onChangeText={(v) => setX('date', fmtD(v))} placeholder="Tarih (GG.AA.YYYY, boşsa bugün)" placeholderTextColor={C.dim} keyboardType="number-pad" maxLength={10} />
                <TextInput style={[s.input, { marginTop: 10 }]} value={xf.note} onChangeText={(v) => setX('note', v)} placeholder="Not (isteğe bağlı)" placeholderTextColor={C.dim} maxLength={120} />
                <TouchableOpacity style={s.btn} onPress={submitMod}><Text style={s.btnText}>Kaydet</Text></TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}
      </SafeAreaView>
    </Modal>
  );
}
function AnalysisScreen({ d, name, docs, onClose }) {
  const now = new Date(), [year, setYear] = useState(now.getFullYear()), [month, setMonth] = useState(now.getMonth());
  const rows = [
    ...(d.fuel || []).map((f) => ({ t: f.t, c: 'Yakıt', a: f.price || 0 })),
    ...(d.exp || []).map((e) => ({ t: e.t, c: e.cat, a: e.amount || 0 })),
    ...(d.mods || []).map((x) => ({ t: x.t, c: 'Modifiye', a: x.cost || 0 })),
    ...(d.maint || []).flatMap((m) => (m.hist || []).map((h) => ({ t: h.t, c: 'Bakım', a: h.cost || 0 }))),
    ...DOCS.flatMap(([k]) => { const dt = parseDate((docs || {})['st_' + k]), a = toNum((docs || {})['amt_' + k]); return dt && a > 0 ? [{ t: dt.getTime(), c: SHORT[k], a }] : []; }),
  ].filter((r) => r.a > 0);
  const years = [...new Set([now.getFullYear(), ...rows.map((r) => new Date(r.t).getFullYear())])].sort((a, b) => a - b), yi = years.indexOf(year);
  const inYear = rows.filter((r) => new Date(r.t).getFullYear() === year);
  const byMonth = Array.from({ length: 12 }, (_, i) => inYear.filter((r) => new Date(r.t).getMonth() === i).reduce((a, r) => a + r.a, 0));
  const total = byMonth.reduce((a, b) => a + b, 0), max = Math.max(...byMonth, 1), cats = {};
  inYear.filter((r) => new Date(r.t).getMonth() === month).forEach((r) => { cats[r.c] = (cats[r.c] || 0) + r.a; });
  const list = Object.entries(cats).sort((a, b) => b[1] - a[1]), mt = byMonth[month], avg = total / (year === now.getFullYear() ? now.getMonth() + 1 : 12);
  const COL = ['#4FD1C5', '#FF9500', '#BF5AF2', '#34C759', '#FF453A', '#4FA3FF', '#FFD60A', '#FF2D55'];
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Analiz</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>{name} · gider tablosu</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, marginTop: 14 }}>
            <TouchableOpacity disabled={yi <= 0} onPress={() => setYear(years[yi - 1])} style={{ padding: 6, opacity: yi <= 0 ? 0.3 : 1 }}><Ionicons name="chevron-back" size={24} color={C.text} /></TouchableOpacity>
            <Text style={{ color: C.text, fontSize: 22, fontWeight: '800' }}>{year}</Text>
            <TouchableOpacity disabled={yi >= years.length - 1} onPress={() => setYear(years[yi + 1])} style={{ padding: 6, opacity: yi >= years.length - 1 ? 0.3 : 1 }}><Ionicons name="chevron-forward" size={24} color={C.text} /></TouchableOpacity>
          </View>
          <Grid>
            <Card icon="cash" color="#34C759" label="Yıllık toplam" value={fmtMoney(total)} />
            <Card icon="calendar" color={C.accent} label="Aylık ortalama" value={fmtMoney(avg)} />
          </Grid>
          <Text style={s.sec}>Aylık gider tablosu</Text>
          <View style={[s.card, { flexBasis: undefined, padding: 6 }]}>
            {byMonth.map((v, i) => (
              <TouchableOpacity key={i} onPress={() => setMonth(i)} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 14, backgroundColor: month === i ? C.sel : 'transparent' }}>
                <Text style={[s.itemTitle, { width: 78 }]}>{MONTHS[i]}</Text>
                <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: C.line, overflow: 'hidden', marginHorizontal: 8 }}><View style={{ width: `${(v / max) * 100}%`, height: 6, backgroundColor: C.accent }} /></View>
                <Text style={[s.itemTitle, { width: 96, textAlign: 'right' }]}>{v ? fmtMoney(v) : '—'}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={s.sec}>{MONTHS[month]} {year}{mt ? ` · ${fmtMoney(mt)}` : ''}</Text>
          {list.length === 0 && <Text style={s.hint}>Bu ayda gider kaydı yok.</Text>}
          {list.map(([c, v], i) => (
            <View key={c} style={s.item}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.itemTitle}>{c}</Text><Text style={s.itemTitle}>{fmtMoney(v)} <Text style={s.itemSub}>%{Math.round((v / mt) * 100)}</Text></Text></View>
              <View style={[s.rbar, { marginTop: 8 }]}><View style={{ width: `${(v / mt) * 100}%`, height: 6, backgroundColor: COL[i % COL.length] }} /></View>
            </View>
          ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function Popover({ a, items, onClose }) {
  const SW = Dimensions.get('window').width;
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex: 1 }}>
        <TouchableOpacity activeOpacity={1} style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={{ position: 'absolute', top: a.y + a.h + 6, left: Math.max(12, Math.min(a.x + a.w - 230, SW - 242)), width: 230, backgroundColor: C.card, borderRadius: 20, borderWidth: 1, borderColor: C.line, paddingVertical: 6, elevation: 8 }}>
          {items.map(([ic, l, fn, col]) => (
            <TouchableOpacity key={l} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 16 }} onPress={() => { onClose(); setTimeout(fn, 250); }}>
              <Ionicons name={ic} size={20} color={col || C.text} /><Text style={[s.itemTitle, col && { color: col }]}>{l}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </Modal>
  );
}
function GarageTab({ vehicles, activeV, trips, careAll, saveCare, docsBy, setDocsBy, rem, setRem, onSelect, onAdd, onEdit, onRemove, openCare }) {
  const W = Dimensions.get('window').width, n = vehicles.length, ref = useRef(null);
  const [idx, setIdx] = useState(Math.max(0, vehicles.findIndex((x) => x.id === activeV))), [sheet, setSheet] = useState(null), [mEdit, setMEdit] = useState(null), [pop, setPop] = useState(null), [costFor, setCostFor] = useState(null), mref = useRef({});
  useEffect(() => {
    const i = Math.max(0, vehicles.findIndex((x) => x.id === activeV));
    setIdx(i);
    const t = setTimeout(() => ref.current && ref.current.scrollTo({ x: i * W, animated: false }), 50);
    return () => clearTimeout(t);
  }, [n]);
  const atAdd = idx >= n, v = vehicles[Math.min(idx, n - 1)];
  if (!v) return null;
  const stat = (x) => {
    const d = (careAll && careAll[x.id]) || { maint: [], fuel: [] }, driven = totals(tripsOf(trips, x.id)).dist, odo = odoOf(d, trips, x.id), mk = monthKey(new Date());
    const inM = (t) => monthKey(new Date(t)) === mk;
    const docs = docsBy[x.id] || {};
    const docCost = DOCS.reduce((a, [k]) => { const dt = parseDate(docs['st_' + k]); return a + (dt && inM(dt.getTime()) ? toNum(docs['amt_' + k]) || 0 : 0); }, 0);
    const cost = (d.fuel || []).filter((f) => inM(f.t)).reduce((a, f) => a + (f.price || 0), 0) + (d.exp || []).filter((e) => inM(e.t)).reduce((a, e) => a + e.amount, 0) + docCost;
    const due = DOCS.map(([k]) => { const dt = parseDate(docs[k]); return dt ? { k, left: daysLeft(dt) } : null; }).filter(Boolean).sort((a, b) => a.left - b.left)[0] || null;
    return { d, driven, odo, cost, docs, due, cons: x.fuel === 'Elektrik' ? null : consOf(d, x) };
  };
  const dueCol = (l) => (l <= 7 ? '#FF453A' : l <= 30 ? C.warn : '#34C759');
  const S = stat(v), nx = nextMaint(S.d, S.odo), ready = careAll !== null;
  const pickPhoto = async (x) => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: true, aspect: [4, 3] });
      if (r.canceled) return;
      const to = FileSystem.documentDirectory + `veh_${x.id}_${Date.now()}.jpg`;
      await FileSystem.copyAsync({ from: r.assets[0].uri, to });
      if (x.photo) FileSystem.deleteAsync(x.photo, { idempotent: true }).catch(() => {});
      onEdit(x.id, { photo: to });
    } catch { AlertX.alert('Fotoğraf eklenemedi', 'Galeri iznini kontrol et.'); }
  };
  const HH = 340;
  const hero = (x) => {
    const st = stat(x), on = x.id === activeV, info = [x.year, x.fuel, st.cons != null ? `${st.cons.toFixed(1).replace('.', ',')} L/100 km` : null].filter(Boolean).join('  ·  ');
    const col = (border) => ({ flex: 1, paddingHorizontal: 16, ...(border ? { borderLeftWidth: 1, borderLeftColor: '#FFFFFF33' } : {}) });
    const sh = { textShadowColor: '#000C', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } };
    return (
      <View key={x.id} style={{ width: W, height: HH, backgroundColor: '#0F1B2B' }}>
        {x.photo ? <Image source={{ uri: x.photo }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingBottom: 50 }]}>
            {LOGOS[x.brand] ? <BrandLogo brand={x.brand} size={120} /> : x.vtype === 'moto' ? <MaterialCommunityIcons name="motorbike" size={90} color="#FFFFFF55" /> : <Ionicons name="car-sport" size={90} color="#FFFFFF55" />}
          </View>
        )}
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none"><Defs><LinearGradient id={'gh' + x.id} x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#000" stopOpacity="0.65" /><Stop offset="0.3" stopColor="#000" stopOpacity="0.1" /><Stop offset="0.5" stopColor="#000" stopOpacity="0.02" /><Stop offset="0.72" stopColor="#000" stopOpacity="0.6" /><Stop offset="1" stopColor="#000" stopOpacity="0.95" /></LinearGradient></Defs><Rect x="0" y="0" width="100%" height="100%" fill={`url(#gh${x.id})`} /></Svg>
        <View style={{ position: 'absolute', top: 16, left: 20, right: 16, flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {LOGOS[x.brand] ? <BrandLogo brand={x.brand} size={30} bare onDark /> : null}
              <Text style={[{ color: '#fff', fontSize: 22, fontWeight: '800', flexShrink: 1 }, sh]} numberOfLines={1}>{LOGOS[x.brand] ? '' : x.brand + ' '}{carName(x)}</Text>
            </View>
            <Text style={[{ color: '#FFFFFFD9', fontSize: 13, marginTop: 6 }, sh]} numberOfLines={1}>{info}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TouchableOpacity disabled={on} onPress={() => onSelect(x.id)} style={{ borderWidth: 1, borderColor: on ? '#6EC7C799' : '#FFFFFF77', backgroundColor: on ? '#0007' : '#FFFFFF2A', borderRadius: 20, paddingHorizontal: 11, paddingVertical: 6 }}>
              <Text style={{ color: on ? '#8FE0E0' : '#fff', fontSize: 11, fontWeight: '700' }}>{on ? 'Sürüşte seçili' : 'Sürüşte kullan'}</Text>
            </TouchableOpacity>
            <View ref={(r) => { mref.current[x.id] = r; }} collapsable={false}>
              <TouchableOpacity onPress={() => mref.current[x.id] && mref.current[x.id].measureInWindow((px, py, w, h) => setPop({ x: px, y: py, w, h, v: x }))} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#0008', alignItems: 'center', justifyContent: 'center' }}><Ionicons name="ellipsis-horizontal" size={18} color="#fff" /></TouchableOpacity>
            </View>
          </View>
        </View>
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', paddingTop: 10, paddingBottom: 30 }}>
          <TouchableOpacity style={col()} onPress={() => setSheet('odo')}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}><Text style={[{ color: '#C3D0E2', fontSize: 12 }, sh]}>Kilometre</Text><Ionicons name="create-outline" size={13} color="#C3D0E2" /></View>
            <Text style={[{ color: '#fff', fontSize: 19, fontWeight: '800', marginTop: 4 }, sh]} numberOfLines={1} adjustsFontSizeToFit>{st.odo != null ? Math.round(st.odo).toLocaleString('tr-TR') : 'Sayaç gir'}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={col(1)} onPress={() => openCare(x.id, 'exp')}>
            <Text style={[{ color: '#C3D0E2', fontSize: 12 }, sh]}>Bu ay</Text>
            <Text style={[{ color: '#fff', fontSize: 19, fontWeight: '800', marginTop: 4 }, sh]} numberOfLines={1} adjustsFontSizeToFit>{fmtMoney(st.cost)}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={col(1)} onPress={() => setSheet('docs')}>
            <Text style={[{ color: '#C3D0E2', fontSize: 12 }, sh]}>Sıradaki vade</Text>
            <Text style={[{ color: '#fff', fontSize: 19, fontWeight: '800', marginTop: 4 }, sh]} numberOfLines={1} adjustsFontSizeToFit>{st.due ? SHORT[st.due.k] : 'Vade ekle'}</Text>
            {st.due && <Text style={[{ color: dueCol(st.due.left), fontSize: 12, fontWeight: '700' }, sh]} numberOfLines={1}>{st.due.left < 0 ? `${-st.due.left} gün geçti` : st.due.left === 0 ? 'Bugün' : `${st.due.left} gün kaldı`}</Text>}
          </TouchableOpacity>
        </View>
      </View>
    );
  };
  const tools = [['atolye', 'Atölye', () => setSheet('mods')], ['yakit', 'Yakıt / Şarj', () => openCare(v.id, 'fuel')], ['masraf', 'Masraflar', () => openCare(v.id, 'exp')], ['analiz', 'Analiz', () => setSheet('analiz')]];
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
      <Text style={[s.title, { paddingHorizontal: 20, marginBottom: 4 }]}>Garajım</Text>
      <View>
      <ScrollView ref={ref} horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={(e) => setIdx(Math.round(e.nativeEvent.contentOffset.x / W))}>
        {vehicles.map(hero)}
        <TouchableOpacity style={{ width: W, height: HH, alignItems: 'center', justifyContent: 'center' }} onPress={() => setSheet('add')}>
          <Ionicons name="add" size={44} color={C.accent} /><Text style={[s.itemTitle, { marginTop: 6 }]}>Araç ekle</Text><Text style={s.itemSub}>Araba veya motor</Text>
        </TouchableOpacity>
      </ScrollView>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 10, flexDirection: 'row', justifyContent: 'center', gap: 6 }}>{Array.from({ length: n + 1 }, (_, i) => <View key={i} style={{ width: i === idx ? 18 : 7, height: 7, borderRadius: 4, backgroundColor: i === idx ? C.accent : '#FFFFFF66' }} />)}</View>
      </View>
      {!atAdd && (
        <View style={{ paddingHorizontal: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-around', marginTop: 4 }}>
            {tools.map(([e, l, fn]) => (
              <TouchableOpacity key={l} style={{ alignItems: 'center', width: 82 }} onPress={fn} disabled={!ready}>
                <Ico k={e} w={72} h={60} />
                <Text style={[s.itemTitle, { marginTop: 8, fontSize: 13, fontWeight: '700' }]} numberOfLines={1}>{l}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={[s.sec, { marginTop: 12 }]}>Yaklaşanlar</Text>
          <TouchableOpacity disabled={!ready} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 24, borderWidth: 1, borderColor: C.line, padding: 18, minHeight: 110 }} onPress={() => { if (nx) setSheet('maint'); else { setMEdit(null); setSheet('mform'); } }}>
            <View style={{ flex: 1 }}>
              <Text style={s.itemSub}>Sıradaki bakım</Text>
              <Text style={{ color: C.text, fontSize: 22, fontWeight: '800', marginTop: 6 }} numberOfLines={1}>{nx ? nx.m.name : 'Plan ekle'}</Text>
              {!!nx && <Text style={{ color: nx.st.col, fontSize: 13, fontWeight: '700', marginTop: 4 }}>{maintParts(nx.st)}</Text>}
            </View>
            <Gauge frac={nx ? maintFrac(nx.m, nx.st) : 0} col={nx ? nx.st.col : C.line} plus={!nx} />
            <Ionicons name="chevron-forward" size={20} color={C.dim} />
          </TouchableOpacity>
        </View>
      )}
      {pop && <Popover a={pop} onClose={() => setPop(null)} items={[['camera-outline', pop.v.photo ? 'Fotoğrafı değiştir' : 'Fotoğraf ekle', () => pickPhoto(pop.v)], ['create-outline', 'Aracı düzenle', () => setSheet('edit')], ['trash-outline', 'Aracı sil', () => onRemove(pop.v.id), '#FF453A']]} />}
      {sheet === 'odo' && ready && <OdoSheet init={S.odo} info={S.d.odo && S.d.odo.t != null ? `${fmtOut(new Date(S.d.odo.t))} tarihinden beri uygulama ${Math.round(S.odo - S.d.odo.km)} km sürüş kaydetti.` : ''} onSave={(km) => { saveCare(v.id, { ...S.d, odo: { km, at: S.driven, t: Date.now() } }); setSheet(null); }} onClose={() => setSheet(null)} />}
      {sheet === 'docs' && <DocsSheet docs={S.docs} setDocs={(d) => setDocsBy((p) => ({ ...p, [v.id]: d }))} rem={rem} setRem={setRem} onClose={() => setSheet(null)} />}
      {sheet === 'maint' && nx && (
        <MaintSheet m={nx.m} st={nx.st} onClose={() => setSheet(null)}
          onDone={() => { const m = nx.m; setSheet(null); setCostFor(m); setTimeout(() => setSheet('cost'), 350); }}
          onEdit={() => { const m = nx.m; setSheet(null); setMEdit(m); setTimeout(() => setSheet('mform'), 350); }}
          onDelete={() => AlertX.alert('Bakım silinsin mi?', nx.m.name, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => { (nx.m.photos || []).forEach((u) => FileSystem.deleteAsync(u, { idempotent: true }).catch(() => {})); saveCare(v.id, { ...S.d, maint: S.d.maint.filter((y) => y.id !== nx.m.id) }); setSheet(null); } }])} />
      )}
      {sheet === 'mform' && ready && <MaintForm init={mEdit} odoNow={S.odo} onSave={(rec) => { saveCare(v.id, putMaint(S.d, rec)); setSheet(null); }} onClose={() => setSheet(null)} />}
      {sheet === 'mods' && ready && <WorkshopScreen d={S.d} name={`${v.brand} ${carName(v)}`} odoNow={S.odo} onSave={(nd) => saveCare(v.id, nd)} onClose={() => setSheet(null)} />}
      {sheet === 'analiz' && ready && <AnalysisScreen d={S.d} name={`${v.brand} ${carName(v)}`} docs={S.docs} onClose={() => setSheet(null)} />}
      {sheet === 'cost' && costFor && <CostSheet name={costFor.name} onDone={(c) => { saveCare(v.id, doneMaint(S.d, costFor, S.odo, c)); setSheet(null); AlertX.alert('Bakım tamamlandı', 'Bakım bugüne çekildi, sonraki bakım için sayaç yeniden başladı.'); }} onClose={() => setSheet(null)} />}
      {sheet === 'add' && <AddVehicle onAdd={(x) => { setSheet(null); onAdd(x); }} onClose={() => setSheet(null)} />}
      {sheet === 'edit' && <AddVehicle init={v} onAdd={(x) => { setSheet(null); onEdit(v.id, x); }} onClose={() => setSheet(null)} />}
    </ScrollView>
  );
}

// ---- Ayarlar / tek tıkla güncelleme ----
function ReplayBox({ t }) {
  const [sat, setSat] = useState(true), [playing, setPlaying] = useState(false), [rate, setRate] = useState(4), [cmd, setCmd] = useState(null), [info, setInfo] = useState({ i: 0, n: 1, v: 0 });
  const send = (js) => setCmd({ js, k: Math.random() });
  const toggle = () => { if (playing) { send('rpPause()'); setPlaying(false); } else { send(`rpPlay(${rate})`); setPlaying(true); } };
  return (
    <View style={{ marginBottom: 12 }}>
      <LeafletMap route={t.route} fit interactive={false} sat={sat} cmd={cmd} style={{ height: 300, borderRadius: 26 }} onTick={(m) => { if (m.t === 'end') setPlaying(false); setInfo((p) => ({ ...p, ...m })); }} />
      <View style={s.rbar}><View style={[s.rfill, { width: `${Math.min(100, (info.i / Math.max(1, info.n - 1)) * 100)}%` }]} /></View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 }}>
        <TouchableOpacity style={s.fab} onPress={toggle}><Ionicons name={playing ? 'pause' : 'play'} size={26} color={C.accent} /></TouchableOpacity>
        <View style={{ flex: 1 }}><Chips opts={[['1×', 1], ['4×', 4], ['16×', 16]]} val={rate} onPick={(v) => { setRate(v); if (playing) send(`rpRate(${v})`); }} /></View>
        <TouchableOpacity style={s.fab} onPress={() => setSat(!sat)}><Ionicons name={sat ? 'map' : 'earth'} size={22} color={C.text} /></TouchableOpacity>
      </View>
      <Text style={[s.itemSub, { marginTop: 8 }]}>Hız: {Math.round(info.v || 0)} km/s</Text>
    </View>
  );
}

function ViewersSheet({ story, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    (async () => {
      try {
        const r = await api(`story_views?story_id=eq.${story.id}&order=viewed_at.desc&select=username,viewed_at`);
        const j = await r.json();
        setRows(r.ok && Array.isArray(j) ? j : 'err');
      } catch { setRows('err'); }
    })();
  }, []);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '70%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.sec}>Görüntüleyenler{Array.isArray(rows) ? ` (${rows.length})` : ''}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          {rows === null && <ActivityIndicator color={C.accent} />}
          {rows === 'err' && <Text style={s.hint}>Liste yüklenemedi. Sunucuda hikaye görüntüleme tablosu (SQL) eksik olabilir.</Text>}
          {Array.isArray(rows) && rows.length === 0 && <Text style={s.hint}>Henüz kimse bakmadı.</Text>}
          <ScrollView>
            {Array.isArray(rows) && rows.map((v) => (
              <View key={v.username} style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
                <View style={[s.pAv, { width: 38, height: 38, borderRadius: 19, marginVertical: 0 }]}><Text style={s.pLetter}>{v.username[0].toUpperCase()}</Text></View>
                <Text style={[s.itemTitle, { flex: 1 }]}>{v.username}</Text><Text style={s.itemSub}>{fmtDate(v.viewed_at)}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
function StoryViewer({ story, me, mine, onClose, onDeleted }) {
  const ub = unpackCap(story.caption), bm = ub.music;
  const [playing, setPlaying] = useState(false), [vw, setVw] = useState(false), [cnt, setCnt] = useState(null);
  const play = async (quiet) => {
    const ok = await playClip(bm.url, bm.start, bm.len || 15);
    setPlaying(ok);
    if (!ok && !quiet) AlertX.alert('Müzik çalınamadı', 'Telefonun sesini ve internet bağlantını kontrol et.');
  };
  useEffect(() => {
    if (!mine && me) api('story_views?on_conflict=story_id,username', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ story_id: story.id, username: me.username }) }).catch(() => {});
    if (mine) api(`story_views?story_id=eq.${story.id}&select=username`).then((r) => r.json()).then((j) => { if (Array.isArray(j)) setCnt(j.length); }).catch(() => {});
    if (bm) ensureAudioPerm().then(() => play(true));
    return () => { stopClip(); };
  }, []);
  const del = () => AlertX.alert('Hikaye silinsin mi?', 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: async () => { try { await api(`stories?id=eq.${story.id}`, { method: 'DELETE' }); } catch {} onDeleted && onDeleted(story.id); onClose(); } }]);
  const download = async () => {
    try {
      const f = FileSystem.cacheDirectory + `hikaye_${story.id}.jpg`;
      await FileSystem.writeAsStringAsync(f, String(story.img).split(',')[1], { encoding: FileSystem.EncodingType.Base64 });
      const p = await MediaLibrary.requestPermissionsAsync(true);
      if (p.granted) { await MediaLibrary.saveToLibraryAsync(f); AlertX.alert('Kaydedildi', 'Hikaye galerine kaydedildi.'); } else await Sharing.shareAsync(f);
    } catch { AlertX.alert('İndirilemedi', 'Tekrar dene.'); }
  };
  const menu = () => AlertX.alert('Hikaye', '', [{ text: 'Hikayeyi indir', onPress: download }, { text: 'Hikayeyi sil', style: 'destructive', onPress: del }, { text: 'Vazgeç', style: 'cancel' }]);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <Image source={{ uri: story.img }} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} resizeMode="contain" />
        <View style={s.svTop}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>{ub.loc && (ub.loc.d || ub.loc.c) ? `📍 ${[ub.loc.d, ub.loc.c].filter(Boolean).join(', ')}` : mine ? 'Hikayen' : ''}</Text>
          <TouchableOpacity onPress={onClose}><Ionicons name="close" size={30} color="#fff" /></TouchableOpacity>
        </View>
        <View style={s.svCap}>
          {!!ub.text && <Text style={{ color: '#fff', fontSize: 17, textAlign: 'center' }}>{ub.text}</Text>}
          {bm && (
            <TouchableOpacity style={s.svMusic} onPress={() => { if (playing) { stopClip(); setPlaying(false); } else play(false); }}>
              <Ionicons name={playing ? 'pause' : 'play'} size={16} color="#fff" /><Text style={{ color: '#fff' }} numberOfLines={1}>♫ {bm.title} — {bm.artist}</Text>
            </TouchableOpacity>
          )}
        </View>
        {mine && (
          <>
            <TouchableOpacity style={[s.svBtn, { left: 18 }]} onPress={() => setVw(true)}><Ionicons name="eye" size={22} color="#fff" /><Text style={{ color: '#fff', fontWeight: '700' }}>{cnt == null ? '' : cnt}</Text></TouchableOpacity>
            <TouchableOpacity style={[s.svBtn, { right: 18 }]} onPress={menu}><Ionicons name="ellipsis-horizontal" size={24} color="#fff" /></TouchableOpacity>
          </>
        )}
        {vw && <ViewersSheet story={story} onClose={() => setVw(false)} />}
      </View>
    </Modal>
  );
}
const simg = new Map();
async function loadStoryImg(id) {
  if (simg.has(id)) return simg.get(id);
  const j = await (await api(`stories?id=eq.${id}&select=img`)).json();
  const m = j[0] && j[0].img;
  if (m) simg.set(id, m);
  return m;
}
function StoryThumb({ st, onOpen }) {
  const [u, setU] = useState(simg.get(st.id) || null);
  useEffect(() => { if (!u) loadStoryImg(st.id).then(setU).catch(() => {}); }, [st.id]);
  return (
    <TouchableOpacity style={{ width: '31%' }} onPress={() => u && onOpen({ ...st, img: u })}>
      {u ? <Image source={{ uri: u }} style={{ width: '100%', aspectRatio: 0.8, borderRadius: 14 }} /> : <View style={{ width: '100%', aspectRatio: 0.8, borderRadius: 14, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={C.accent} /></View>}
      {unpackCap(st.caption).music ? <Text style={s.sbadge}>♫</Text> : null}
      <Text style={[s.itemSub, { fontSize: 11, marginTop: 4 }]}>{fmtDate(st.created_at)}</Text>
    </TouchableOpacity>
  );
}
function MyStories({ me, onClose, onAdd }) {
  const [tab, setTab] = useState('cur'), [rows, setRows] = useState(null), [big, setBig] = useState(null);
  const load = async () => {
    setRows(null);
    try {
      const iso = new Date(Date.now() - 864e5).toISOString();
      const r = await api(`stories?username=eq.${encodeURIComponent(me.username)}&created_at=${tab === 'cur' ? 'gte' : 'lt'}.${iso}&order=created_at.desc&limit=60&select=id,caption,created_at`);
      const j = await r.json();
      setRows(Array.isArray(j) ? j : []);
    } catch { setRows([]); }
  };
  useEffect(() => { load(); }, [tab]);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Hikayelerim</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <View style={{ alignItems: 'flex-start', marginBottom: 6 }}><Chips opts={[['Güncel', 'cur'], ['Arşiv', 'arc']]} val={tab} onPick={setTab} /></View>
          {tab === 'cur' && <TouchableOpacity style={[s.btn, { marginTop: 8, marginBottom: 14 }]} onPress={onAdd}><Text style={s.btnText}>Hikaye ekle</Text></TouchableOpacity>}
          {tab === 'arc' && <Text style={[s.itemSub, { marginVertical: 10 }]}>24 saati dolan hikayelerin burada saklanır (30 gün).</Text>}
          {rows === null && <ActivityIndicator color={C.accent} />}
          {rows && rows.length === 0 && <Text style={s.hint}>{tab === 'cur' ? 'Aktif hikayen yok. Hikayeler 24 saat görünür.' : 'Arşivde hikaye yok.'}</Text>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(rows || []).map((x) => <StoryThumb key={x.id} st={x} onOpen={setBig} />)}</View>
        </ScrollView>
        {big && <StoryViewer story={big} me={me} mine onClose={() => setBig(null)} onDeleted={load} />}
      </SafeAreaView>
    </Modal>
  );
}
function PersonSheet({ u, me, onClose }) {
  const [pr, setPr] = useState(null), [st, setSt] = useState([]), [big, setBig] = useState(null);
  useEffect(() => {
    (async () => {
      try {
        let pq = await api(`profiles?username=eq.${encodeURIComponent(u)}&select=username,total_km,top_speed,trips,car_brand,car_model,car_year,avatar`);
        if (!pq.ok) pq = await api(`profiles?username=eq.${encodeURIComponent(u)}&select=username,total_km,top_speed,trips,car_brand,car_model,car_year`);
        setPr((await pq.json())[0] || { username: u });
        setSt(await (await api(`stories?username=eq.${encodeURIComponent(u)}&created_at=gte.${new Date(Date.now() - 864e5).toISOString()}&order=created_at.desc&select=id,caption,img,created_at`)).json());
      } catch {}
    })();
  }, [u]);
  return (
    <>
      <Modal visible transparent animationType="slide" onRequestClose={onClose}>
        <View style={s.modalBg}>
          <View style={s.modal}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {pr && pr.avatar ? <Image source={{ uri: pr.avatar }} style={{ width: 56, height: 56, borderRadius: 28 }} /> : <View style={[s.pAv, { width: 56, height: 56, borderRadius: 28 }]}><Text style={s.pLetter}>{u[0].toUpperCase()}</Text></View>}
              <View style={{ flex: 1 }}><Text style={s.name}>{u}</Text><Text style={s.itemSub}>{pr?.car_brand ? `${pr.car_brand} ${pr.car_model} · ${pr.car_year || ''}` : ''}</Text></View>
            </View>
            {pr?.total_km != null && <Text style={[s.itemSub, { marginTop: 10 }]}>{pr.total_km.toFixed(0)} km · {pr.trips} sürüş · maks. {Math.round(pr.top_speed)} km/s</Text>}
            <Text style={s.sec}>Hikayeler (24 saat)</Text>
            <ScrollView horizontal>
              {(!Array.isArray(st) || st.length === 0) && <Text style={s.hint}>Aktif hikaye yok.</Text>}
              {Array.isArray(st) && st.map((x) => <TouchableOpacity key={x.id} onPress={() => setBig(x)}><Image source={{ uri: x.img }} style={s.sthumb} />{unpackCap(x.caption).music ? <Text style={s.sbadge}>♫</Text> : null}</TouchableOpacity>)}
            </ScrollView>
            <TouchableOpacity style={[s.btn, { backgroundColor: C.line }]} onPress={onClose}><Text style={[s.btnText, { color: C.text }]}>Kapat</Text></TouchableOpacity>
          </View>
        </View>
      </Modal>
      {big && <StoryViewer story={big} me={me} mine={false} onClose={() => setBig(null)} />}
    </>
  );
}

// ---- Açılış animasyonu ----
function Intro({ onDone }) {
  const t = useRef(new Animated.Value(0)).current, fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    // ilk 450 ms logo sabit kalır: uygulamanın ağır ilk çizimi animasyonla çakışmasın
    const id = setTimeout(() => {
      Animated.sequence([
        Animated.timing(t, { toValue: 1, duration: 950, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
        Animated.timing(fade, { toValue: 0, duration: 260, useNativeDriver: true }),
      ]).start(() => onDone());
    }, 450);
    return () => clearTimeout(id);
  }, []);
  const I = (r, o, x) => t.interpolate({ inputRange: r, outputRange: o, ...(x || {}) });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#0B2B4A', alignItems: 'center', justifyContent: 'center', opacity: fade }]}>
      <StatusBar style="light" />
      {[0.4, 0.6].map((y, i) => (
        <Animated.View key={i} renderToHardwareTextureAndroid style={{ position: 'absolute', top: `${y * 100}%`, left: 0, width: 160, height: 3, borderRadius: 2, backgroundColor: i === 1 ? '#FF9A3C' : '#6EC7C7', opacity: I([0, 0.3, 0.8, 1], [0, 0.9, 0.5, 0]), transform: [{ translateX: I([0, 1], [-180, 560 + i * 40]) }] }} />
      ))}
      <Animated.View renderToHardwareTextureAndroid style={{ position: 'absolute', width: 160, height: 160, borderRadius: 80, borderWidth: 2, borderColor: '#6EC7C7', opacity: I([0, 0.25, 1], [0, 0.55, 0]), transform: [{ scale: I([0, 1], [0.8, 2.2]) }] }} />
      <Animated.Image renderToHardwareTextureAndroid source={require('./splash-icon.png')} style={{ width: 220, height: 220, transform: [{ scale: I([0, 0.5, 1], [1, 1.06, 1]) }] }} resizeMode="contain" />
      <Animated.Text renderToHardwareTextureAndroid style={{ color: '#fff', fontSize: 30, fontWeight: '800', fontStyle: 'italic', marginTop: 6, opacity: I([0.25, 0.65], [0, 1], { extrapolate: 'clamp' }), transform: [{ translateY: I([0.25, 0.65], [14, 0], { extrapolate: 'clamp' }) }] }}>ApexDrive</Animated.Text>
    </Animated.View>
  );
}

// ---- Müzik (iTunes önizleme) ----
const MARK = '\u2063\u266B';
const packCap = (cap, m, loc) => (m || (loc && (loc.d || loc.c)) ? `${cap}${MARK}${JSON.stringify({ v: 2, m: m || null, loc: loc || null })}` : cap);
const unpackCap = (c) => {
  const x = String(c || ''), i = x.indexOf(MARK);
  if (i < 0) return { text: x, music: null, loc: null };
  try {
    const j = JSON.parse(x.slice(i + MARK.length));
    if (j && j.v === 2) return { text: x.slice(0, i), music: j.m || null, loc: j.loc || null };
    return { text: x.slice(0, i), music: j, loc: null };
  } catch { return { text: x.slice(0, i), music: null, loc: null }; }
};
const AUD_TOKEN = CFG.AUDIUS_TOKEN || '';
const sfx = { s: null };
async function stopClip() { try { if (sfx.s) await sfx.s.unloadAsync(); } catch {} sfx.s = null; }
async function playClip(url, start, len = 15) {
  await stopClip();
  try { await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, shouldDuckAndroid: true }); } catch {}
  try {
    const { sound } = await Audio.Sound.createAsync({ uri: url, ...(AUD_TOKEN && String(url).includes('api.audius.co') ? { headers: { Authorization: `Bearer ${AUD_TOKEN}` } } : {}) }, { shouldPlay: true, positionMillis: start * 1000 });
    sfx.s = sound;
    sound.setOnPlaybackStatusUpdate((st) => { if (st.isLoaded && st.positionMillis >= (start + len) * 1000) sound.setPositionAsync(start * 1000).catch(() => {}); });
    return true;
  } catch { return false; }
}
// Hikayede müzik dinlemek için ses iznini ilk kez bakarken sorar; bir daha sormaz
async function ensureAudioPerm() {
  try {
    if (Platform.OS !== 'android') return;
    if (await AsyncStorage.getItem('@apexdrive_audioperm')) return;
    await AsyncStorage.setItem('@apexdrive_audioperm', '1');
    await MediaLibrary.requestPermissionsAsync(false, ['audio']);
  } catch {}
}
const big = (u) => String(u || '').replace('100x100', '600x600');
const fmtT = (x) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
const waveBars = (seed, n = 52) => {
  let h = 7; for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const out = []; let prev = 0.5;
  for (let i = 0; i < n; i++) { h = (h * 1664525 + 1013904223) >>> 0; prev = 0.25 + 0.75 * (0.5 * prev + 0.5 * (h / 4294967296)); out.push(prev); }
  return out;
};
// Şarkının tamamını gösterir; kutu sabit, şerit kayar (Instagram gibi)
function Wave({ seed, total, start, len, onChange, onEnd }) {
  const W = Dimensions.get('window').width - 40, pps = 14;
  const bars = useMemo(() => waveBars(seed, Math.max(1, Math.ceil(total))), [seed, total]);
  const g = useRef({ s0: 0 }).current, P = useRef({});
  P.current = { start, len, total, onChange, onEnd };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => { g.s0 = P.current.start; },
    onPanResponderMove: (_, gs) => { const n = Math.max(0, Math.min(P.current.total - P.current.len, g.s0 - gs.dx / pps)); P.current.onChange(Math.round(n * 2) / 2); },
    onPanResponderRelease: () => P.current.onEnd(),
  })).current;
  const wl = (W - len * pps) / 2;
  return (
    <View style={{ width: W, height: 64, overflow: 'hidden', justifyContent: 'center' }} {...pan.panHandlers}>
      <View style={{ position: 'absolute', left: wl - start * pps, flexDirection: 'row', alignItems: 'center', height: 48 }}>
        {bars.map((b, i) => <View key={i} style={{ width: pps - 3, marginHorizontal: 1.5, height: 8 + b * 36, borderRadius: 3, backgroundColor: i >= start - 0.5 && i < start + len ? '#fff' : '#ffffff55' }} />)}
      </View>
      <View pointerEvents="none" style={{ position: 'absolute', left: wl, width: len * pps, top: 2, bottom: 2, borderRadius: 12, borderWidth: 3, borderColor: '#FFB02E' }} />
    </View>
  );
}
function MusicSticker({ m }) {
  const st = m.style || 'label', col = m.color || '#FFFFFF', sh = { textShadowColor: '#0008', textShadowRadius: 6 };
  if (st === 'only') return <Text style={{ color: col, fontSize: 28, ...sh }}>Sadece Müzik</Text>;
  if (st === 'album') return <View style={{ alignItems: 'center' }}><Image source={{ uri: big(m.art) }} style={{ width: 220, height: 220, borderRadius: 8 }} /><Text style={[s.msT, { color: col }]}>{m.title}</Text><Text style={[s.msA, { color: col }]}>{m.artist}</Text></View>;
  if (st === 'vinyl') {
    return (
      <View style={{ alignItems: 'center' }}>
        <View style={s.vOut}><View style={s.vR1}><View style={s.vR2}><Image source={{ uri: big(m.art) }} style={s.vArt} /></View></View></View>
        <Text style={[s.msT, { color: col }]}>{m.title}</Text><Text style={[s.msA, { color: col }]}>{m.artist}</Text>
      </View>
    );
  }
  return (
    <View style={s.msLabel}>
      {m.art ? <Image source={{ uri: m.art }} style={{ width: 48, height: 48, borderRadius: 8 }} /> : null}
      <View style={{ maxWidth: 170 }}><Text style={{ color: '#111', fontWeight: '800', fontSize: 16 }} numberOfLines={1}>{m.title}</Text><Text style={{ color: '#333', fontSize: 15 }} numberOfLines={1}>{m.artist}</Text></View>
    </View>
  );
}
async function searchSongs(src, q) {
  if (src === 'full') {
    const r = await fetch(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&limit=25&app_name=ApexDrive`, { headers: AUD_TOKEN ? { Authorization: `Bearer ${AUD_TOKEN}` } : {} });
    if (!r.ok) throw new Error('audius ' + r.status);
    const j = await r.json();
    return (j.data || []).filter((t) => t.is_streamable !== false && t.duration > 20).map((t) => ({ key: 'a' + t.id, title: t.title, artist: (t.user && t.user.name) || '', art: t.artwork ? t.artwork['150x150'] || t.artwork['480x480'] || null : null, url: `https://api.audius.co/v1/tracks/${t.id}/stream?app_name=ApexDrive`, total: Math.floor(t.duration) }));
  }
  const j = await (await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=25&country=TR`)).json();
  return (j.results || []).filter((x) => x.previewUrl).map((x) => ({ key: 'i' + x.trackId, title: x.trackName, artist: x.artistName, art: x.artworkUrl100, url: x.previewUrl, total: 30 }));
}
function MusicSheet({ onPick, onClose }) {
  const [q, setQ] = useState(''), [src, setSrc] = useState('pop'), [res, setRes] = useState([]), [busy, setBusy] = useState(false), [sel, setSel] = useState(null), [err, setErr] = useState('');
  useEffect(() => () => { stopClip(); }, []);
  const search = async (s2 = src) => {
    if (!q.trim()) return;
    setBusy(true); setErr('');
    try {
      const r = await searchSongs(s2, q.trim());
      setRes(r); if (!r.length) setErr('Sonuç bulunamadı.');
    } catch { setErr(s2 === 'full' ? 'Tam şarkı kaynağı şu an yanıt vermedi. Biraz sonra dene ya da Popüler\'i seç.' : 'Arama yapılamadı. İnternetini kontrol et.'); }
    setBusy(false);
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, height: '82%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>Müzik ekle</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <View style={{ alignItems: 'flex-start' }}><Chips opts={[['Popüler (30 sn)', 'pop'], ['Tam şarkı', 'full']]} val={src} onPick={(v) => { setSrc(v); setRes([]); setSel(null); stopClip(); setErr(''); }} /></View>
          <Text style={[s.itemSub, { marginVertical: 8 }]}>{src === 'full' ? 'Tam şarkılar Audius\'taki bağımsız sanatçılardan gelir, popüler hit şarkıların çoğu yoktur. Şarkının tamamından kısım seçebilirsin.' : 'Popüler şarkılar için yalnızca 30 saniyelik önizleme kullanılabilir.'}</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TextInput style={[s.input, { flex: 1, marginTop: 0, padding: 12 }]} value={q} onChangeText={setQ} onSubmitEditing={() => search()} returnKeyType="search" placeholder="Şarkı veya sanatçı ara" placeholderTextColor={C.dim} />
            <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={() => search()}><Ionicons name="search" size={18} color="#06101F" /></TouchableOpacity>
          </View>
          {busy && <ActivityIndicator color={C.accent} style={{ marginTop: 12 }} />}
          {!!err && <Text style={s.hint}>{err}</Text>}
          <FlatList data={res} keyExtractor={(r) => r.key} style={{ marginTop: 10 }} keyboardShouldPersistTaps="handled" renderItem={({ item }) => (
            <TouchableOpacity style={[s.item, { flexDirection: 'row', alignItems: 'center' }, sel?.key === item.key && { borderWidth: 1, borderColor: C.accent }]} onPress={() => { setSel(item); playClip(item.url, 0, 15); }}>
              {item.art ? <Image source={{ uri: item.art }} style={{ width: 46, height: 46, borderRadius: 10, marginRight: 12 }} /> : <View style={{ width: 46, height: 46, borderRadius: 10, marginRight: 12, backgroundColor: C.line }} />}
              <View style={{ flex: 1 }}><Text style={s.itemTitle} numberOfLines={1}>{item.title}</Text><Text style={s.itemSub} numberOfLines={1}>{item.artist} · {fmtT(item.total)}</Text></View>
              <Ionicons name={sel?.key === item.key ? 'volume-high' : 'play-circle'} size={26} color={C.accent} />
            </TouchableOpacity>
          )} />
          {sel && <TouchableOpacity style={s.btn} onPress={() => { stopClip(); onPick({ title: sel.title, artist: sel.artist, art: sel.art, url: sel.url, total: sel.total }); }}><Text style={s.btnText}>Seç</Text></TouchableOpacity>}
        </View>
      </View>
    </Modal>
  );
}
const PCOL = [...TCOLORS, '#FF2D55', '#00E5FF', '#76FF03', '#FFEA00'];
const STY = [['only', 'ban'], ['label', 'pricetag'], ['album', 'square'], ['vinyl', 'disc']];
function MusicEditor({ song, uri, init, onCancel, onDone }) {
  const total = song.total || 30;
  const [len, setLen] = useState(Math.min(init ? init.len : 15, total)), [start, setStart] = useState(init ? init.start : 0), [style, setStyle] = useState(init ? init.style : 'label'), [color, setColor] = useState(init ? init.color : '#FFFFFF');
  const [pal, setPal] = useState(false), [playing, setPlaying] = useState(true);
  useEffect(() => { playClip(song.url, start, len).then(setPlaying); return () => { stopClip(); }; }, []);
  const replay = (s0, l0) => playClip(song.url, s0, l0).then(setPlaying);
  const m = { ...song, start, len, style, color };
  const cycle = () => { const nl = Math.min(len === 15 ? 10 : len === 10 ? 5 : 15, total), ns = Math.min(start, Math.max(0, total - nl)); setLen(nl); setStart(ns); replay(ns, nl); };
  return (
    <Modal visible animationType="slide" onRequestClose={onCancel}>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000B' }]} />
        <SafeAreaView style={{ flex: 1 }}>
          <View style={s.meTop}>
            <TouchableOpacity onPress={() => { stopClip(); onCancel(); }}><Text style={s.meTxt}>İptal</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setPal(!pal)} style={[s.meColor, { backgroundColor: color }]}><Ionicons name="color-palette" size={20} color="#000" /></TouchableOpacity>
            <TouchableOpacity onPress={() => { stopClip(); onDone(m); }}><Text style={s.meTxt}>Bitti</Text></TouchableOpacity>
          </View>
          {pal && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 54 }} contentContainerStyle={{ gap: 10, paddingHorizontal: 18, alignItems: 'center' }}>{PCOL.map((c) => <TouchableOpacity key={c} onPress={() => setColor(c)} style={[s.dot, { width: 34, height: 34, borderRadius: 17, backgroundColor: c, borderColor: color === c ? '#fff' : '#ffffff44' }]} />)}</ScrollView>}
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}><MusicSticker m={m} /></View>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14, marginBottom: 4 }}>
            {STY.map(([k, g]) => (
              <TouchableOpacity key={k} onPress={() => setStyle(k)} style={[s.meSty, style === k && { backgroundColor: '#fff' }]}><Ionicons name={g} size={24} color={style === k ? '#FF2D55' : '#fff'} /></TouchableOpacity>
            ))}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginTop: 14 }}>
            <TouchableOpacity onPress={cycle} style={s.meLen}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{len}</Text></TouchableOpacity>
            <Text style={{ color: '#fff', fontWeight: '700' }}>{fmtT(start)} – {fmtT(start + len)} / {fmtT(total)}</Text>
            <TouchableOpacity onPress={() => { if (playing) { stopClip(); setPlaying(false); } else replay(start, len); }} style={[s.meLen, { backgroundColor: '#fff', borderWidth: 0 }]}><Ionicons name={playing ? 'stop' : 'play'} size={20} color="#000" /></TouchableOpacity>
          </View>
          <View style={{ alignItems: 'center', marginTop: 10, marginBottom: 14 }}>
            <Wave seed={song.title + song.artist} total={total} start={start} len={len} onChange={setStart} onEnd={() => replay(start, len)} />
            <Text style={[s.hint, { color: '#ffffffaa' }]}>Şarkıyı kaydırarak çalacak kısmı seç</Text>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
// Çok parmaklı yerleştirme: sürükle, iki parmakla büyüt/küçült/döndür
function Sticker({ children, x0, y0, onDrag, hit, onDrop }) {
  const st = useRef({ x: x0, y: y0, s: 1, r: 0 }).current, g = useRef({ lx: 0, ly: 0 }).current, P = useRef({}), [, bump] = useState(0);
  P.current = { onDrag, hit, onDrop };
  const cen = (e) => {
    const t = e.nativeEvent.touches || [], n = t.length;
    if (!n) return null;
    let x = 0, y = 0; t.forEach((q) => { x += q.pageX; y += q.pageY; });
    return { x: x / n, y: y / n, n, d: n > 1 ? Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY) : 0, a: n > 1 ? Math.atan2(t[1].pageY - t[0].pageY, t[1].pageX - t[0].pageX) : 0 };
  };
  const base = (c) => { g.n = c.n; g.cx = c.x; g.cy = c.y; g.sx = st.x; g.sy = st.y; g.d = c.d; g.a = c.a; g.s = st.s; g.r = st.r; };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => { const c = cen(e); if (c) { base(c); g.lx = c.x; g.ly = c.y; } P.current.onDrag(true, false); },
    onPanResponderMove: (e) => {
      const c = cen(e);
      if (!c) return;
      if (c.n !== g.n) base(c);
      st.x = g.sx + (c.x - g.cx); st.y = g.sy + (c.y - g.cy);
      if (c.n > 1 && g.d > 0) { st.s = Math.max(0.3, Math.min(6, g.s * (c.d / g.d))); st.r = g.r + (c.a - g.a); }
      g.lx = c.x; g.ly = c.y;
      P.current.onDrag(true, P.current.hit(c.x, c.y)); bump((v) => v + 1);
    },
    onPanResponderRelease: () => { const o = P.current.hit(g.lx, g.ly); P.current.onDrag(false, false); P.current.onDrop(o); },
    onPanResponderTerminate: () => { P.current.onDrag(false, false); },
  })).current;
  return <View {...pan.panHandlers} style={{ position: 'absolute', left: st.x, top: st.y, padding: 16, transform: [{ rotate: `${st.r}rad` }, { scale: st.s }] }}>{children}</View>;
}
const SR = [['9:16', 16 / 9], ['4:5', 1.25], ['1:1', 1]];
function StoryEditor({ uri, onDone, onCancel, busy: pb }) {
  const { width: SW, height: SH } = Dimensions.get('window');
  const [ri, setRi] = useState(0), [items, setItems] = useState([]), [txt, setTxt] = useState(null), [mus, setMus] = useState(false), [song, setSong] = useState(null), [busy, setBusy] = useState(false), [drag, setDrag] = useState({ on: false, over: false });
  const shot = useRef(null), wrap = useRef(null), org = useRef({ x: 0, y: 0 });
  const ch = Math.min((SW - 32) * SR[ri][1], SH * 0.64), cw = ch / SR[ri][1];
  const add = (it) => setItems((p) => [...p, { id: Date.now() + Math.random(), ...it }]);
  const hit = (cx, cy) => Math.hypot(cx - (org.current.x + cw / 2), cy - (org.current.y + ch - 44)) < 56;
  const done = async () => {
    setBusy(true);
    try {
      const b = await captureRef(shot, { format: 'jpg', quality: 0.65, result: 'base64', width: 720, height: Math.round(720 * SR[ri][1]) });
      const mi = items.filter((x) => x.kind === 'music').pop();
      onDone(b, mi ? { title: mi.m.title, artist: mi.m.artist, art: mi.m.art, url: mi.m.url, start: mi.m.start, len: mi.m.len } : null);
    } catch { AlertX.alert('Hazırlanamadı', 'Görsel oluşturulamadı, tekrar dene.'); }
    setBusy(false);
  };
  return (
    <Modal visible animationType="slide" onRequestClose={onCancel}>
      <SafeAreaView style={s.root}>
        <View style={s.edTop}>
          <TouchableOpacity onPress={onCancel} style={{ padding: 6 }}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity>
          <TouchableOpacity style={s.edOk} onPress={done} disabled={busy || pb}><Ionicons name="paper-plane" size={18} color="#06101F" /><Text style={s.btnText}>{busy || pb ? 'Paylaşılıyor...' : 'Paylaş'}</Text></TouchableOpacity>
        </View>
        <View style={{ alignItems: 'center' }}>
          <View ref={wrap} onLayout={() => wrap.current && wrap.current.measureInWindow((x, y) => { org.current = { x, y }; })} style={{ width: cw, height: ch }}>
            <View ref={shot} collapsable={false} style={{ width: cw, height: ch, borderRadius: 18, overflow: 'hidden', backgroundColor: '#000' }}>
              <Image source={{ uri }} style={{ width: cw, height: ch }} resizeMode="cover" />
              {items.map((it) => (
                <Sticker key={it.id} x0={cw * 0.1} y0={ch * (it.kind === 'music' ? 0.28 : 0.4)} onDrag={(a, o) => setDrag({ on: a, over: o })} hit={hit} onDrop={(o) => { if (o) setItems((p) => p.filter((x) => x.id !== it.id)); }}>
                  {it.kind === 'text' ? <Text style={[s.edTxt, { color: it.c }]}>{it.t}</Text> : <MusicSticker m={it.m} />}
                </Sticker>
              ))}
            </View>
            <View style={s.edTools}>
              <TouchableOpacity style={s.edBtn} onPress={() => setTxt({ t: '', c: '#FFFFFF' })}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>Aa</Text></TouchableOpacity>
              <TouchableOpacity style={s.edBtn} onPress={() => setMus(true)}><Ionicons name="musical-notes" size={22} color="#fff" /></TouchableOpacity>
              <TouchableOpacity style={s.edBtn} onPress={() => setItems((p) => p.slice(0, -1))}><Ionicons name="arrow-undo" size={22} color="#fff" /></TouchableOpacity>
            </View>
            {drag.on && <View style={[s.edTrash, drag.over && { backgroundColor: '#FF453A' }]}><Ionicons name="trash" size={26} color="#fff" /></View>}
          </View>
        </View>
        <View style={{ alignItems: 'center', marginTop: 12 }}><Chips opts={SR.map(([l], i) => [l, i])} val={ri} onPick={setRi} /></View>
        <Text style={[s.hint, { marginTop: 8 }]}>Sürükle, iki parmakla büyüt/küçült/döndür. Silmek için alttaki çöp kutusuna bırak.</Text>
        {txt && (
          <Modal visible transparent animationType="fade" onRequestClose={() => setTxt(null)}>
            <View style={s.modalBg}>
              <View style={s.modal}>
                <TextInput style={[s.input, { marginTop: 0 }]} value={txt.t} onChangeText={(t) => setTxt({ ...txt, t })} placeholder="Yazını yaz" placeholderTextColor={C.dim} autoFocus maxLength={80} multiline />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
                  {TCOLORS.map((c) => <TouchableOpacity key={c} onPress={() => setTxt({ ...txt, c })} style={[s.dot, { width: 34, height: 34, borderRadius: 17, backgroundColor: c, borderColor: txt.c === c ? C.accent : C.line }]} />)}
                </View>
                <TouchableOpacity style={s.btn} onPress={() => { if (txt.t.trim()) add({ kind: 'text', t: txt.t.trim(), c: txt.c }); setTxt(null); }}><Text style={s.btnText}>Ekle</Text></TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}
        {mus && <MusicSheet onClose={() => setMus(false)} onPick={(sg) => { setMus(false); setSong(sg); }} />}
        {song && <MusicEditor song={song} uri={uri} onCancel={() => setSong(null)} onDone={(m) => { setSong(null); setItems((p) => [...p.filter((x) => x.kind !== 'music'), { id: Date.now() + Math.random(), kind: 'music', m }]); }} />}
      </SafeAreaView>
    </Modal>
  );
}
function StoryComposer({ me, pos, onClose }) {
  const [uri, setUri] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
        if (r.canceled) onClose(); else setUri(r.assets[0].uri);
      } catch { onClose(); }
    })();
  }, []);
  const post = async (b64, music) => {
    setBusy(true);
    try {
      let p = pos;
      try { p = (await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), new Promise((_, rj) => setTimeout(() => rj(0), 8000))])).coords; } catch {}
      const loc = await placeOf(p.latitude, p.longitude);
      await api('stories?created_at=lt.' + new Date(Date.now() - 30 * 864e5).toISOString(), { method: 'DELETE' });
      const row = { username: me.username, car: me.car ? `${me.car.brand} ${me.car.model}` : '', lat: +p.latitude.toFixed(3), lon: +p.longitude.toFixed(3), caption: packCap('', music, loc), img: `data:image/jpeg;base64,${b64}` };
      const r = await api('stories', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) });
      if (!r.ok) throw 0;
      AlertX.alert('Hikaye paylaşıldı', [loc.d, loc.c].filter(Boolean).length ? `${[loc.d, loc.c].filter(Boolean).join(', ')} konumunda 24 saat yayında.` : 'Hikayen 24 saat yayında.', [{ text: 'Tamam' }]);
      onClose();
    } catch { AlertX.alert('Paylaşılamadı', 'Bağlantını ve sunucu ayarlarını kontrol et.'); setBusy(false); }
  };
  if (!uri) return null;
  return <StoryEditor uri={uri} busy={busy} onCancel={onClose} onDone={post} />;
}

// ---- Kulüp yardımcıları ----
async function shrink(uri, w, png) {
  try {
    const r = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: w } }], { compress: 0.6, format: png ? ImageManipulator.SaveFormat.PNG : ImageManipulator.SaveFormat.JPEG, base64: true });
    return `data:image/${png ? 'png' : 'jpeg'};base64,${r.base64}`;
  } catch { return null; }
}
const mcache = new Map();
async function loadMedia(id) {
  if (mcache.has(id)) return mcache.get(id);
  const j = await (await api(`club_posts?id=eq.${id}&select=media`)).json();
  const m = j[0] && j[0].media;
  if (m) mcache.set(id, m);
  return m;
}
async function openClubFile(p) {
  try {
    const m = JSON.parse(p.meta || '{}'), b = await loadMedia(p.id);
    const f = FileSystem.cacheDirectory + String(m.name || 'dosya').replace(/[^\w.\-]/g, '_');
    await FileSystem.writeAsStringAsync(f, b, { encoding: FileSystem.EncodingType.Base64 });
    await Sharing.shareAsync(f, { mimeType: m.mime });
  } catch { AlertX.alert('Dosya açılamadı', 'Tekrar dene.'); }
}
const fileMeta = (p) => { try { return JSON.parse(p.meta || '{}'); } catch { return {}; } };
const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
// Parmakla yakınlaştırma: iki parmakla (parmakların olduğu noktaya) büyüt/küçült, çift dokunarak aç/kapat, büyükken sürükle.
// Tek parmak ve büyütülmemişken dokunuşu almaz, böylece yandaki fotoğrafa kaydırma (liste) engellenmez.
// onTap: tek dokunuş (çift dokunuştan ayırmak için 300 ms beklenir). onZoom: yakınlaşma durumu değişince (listenin kaymasını kapatmak için).
// Dönüşüm Animated değerleriyle güncellenir (her harekette yeniden çizim yok), böylece akıcı çalışır.
function ZoomImage({ uri, w, h, onZoom, onTap }) {
  const st = useRef({ s: 1, x: 0, y: 0 }).current, g = useRef({ n: 0, z: false, pinch: false, lastTap: 0, tapOk: false }).current, P = useRef({});
  const sc = useRef(new Animated.Value(1)).current, tx = useRef(new Animated.Value(0)).current, ty = useRef(new Animated.Value(0)).current;
  const ctr = useRef({ x: Dimensions.get('window').width / 2, y: Dimensions.get('window').height / 2 }); // resmin ekrandaki merkezi
  P.current = { onZoom, onTap, w, h };
  const flag = (z) => { if (z !== g.z) { g.z = z; P.current.onZoom && P.current.onZoom(z); } };
  const set = (s1, x1, y1, animate) => {
    const s2 = Math.max(1, Math.min(5, s1)), mx = (P.current.w * (s2 - 1)) / 2, my = (P.current.h * (s2 - 1)) / 2;
    st.s = s2; st.x = s2 === 1 ? 0 : Math.max(-mx, Math.min(mx, x1)); st.y = s2 === 1 ? 0 : Math.max(-my, Math.min(my, y1));
    flag(s2 > 1.01 || g.pinch);
    if (animate) Animated.parallel([sc, tx, ty].map((v, i) => Animated.timing(v, { toValue: [st.s, st.x, st.y][i], duration: 200, useNativeDriver: false }))).start();
    else { sc.setValue(st.s); tx.setValue(st.x); ty.setValue(st.y); }
  };
  const cen = (e) => {
    const t = e.nativeEvent.touches || [], n = t.length;
    if (!n) return null;
    let x = 0, y = 0; t.forEach((q) => { x += q.pageX; y += q.pageY; });
    return { x: x / n, y: y / n, n, d: n > 1 ? Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY) : 0 };
  };
  const base = (c) => { g.n = c.n; g.cx = c.x; g.cy = c.y; g.d = c.d; g.s = st.s; g.sx = st.x; g.sy = st.y; };
  const done = () => { g.pinch = false; if (st.s < 1.02) set(1, 0, 0, st.s !== 1); else set(st.s, st.x, st.y); };
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: (e) => e.nativeEvent.touches.length > 1 || st.s > 1,
    onMoveShouldSetPanResponder: (e) => e.nativeEvent.touches.length > 1 || st.s > 1,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      const c = cen(e);
      if (!c) return;
      sc.stopAnimation((v) => { st.s = v; }); tx.stopAnimation((v) => { st.x = v; }); ty.stopAnimation((v) => { st.y = v; }); // süren animasyonu durdur
      g.pinch = c.n > 1; base(c);
      if (g.pinch) flag(true); // iki parmak başladı: listenin kaymasını hemen kapat
    },
    onPanResponderMove: (e) => {
      const c = cen(e);
      if (!c) return;
      if (c.n !== g.n) base(c);
      if (c.n > 1 && g.d > 0) {
        g.pinch = true; flag(true);
        const s = Math.max(1, Math.min(5, g.s * (c.d / g.d))), k = s / g.s;
        set(s, c.x - ctr.current.x - k * (g.cx - ctr.current.x - g.sx), c.y - ctr.current.y - k * (g.cy - ctr.current.y - g.sy));
      } else if (st.s > 1) {
        set(st.s, g.sx + (c.x - g.cx), g.sy + (c.y - g.cy));
      }
    },
    onPanResponderRelease: done,
    onPanResponderTerminate: done,
  })).current;
  // Tek/çift dokunma ham dokunuş olaylarından okunur (kaydırma ve yakınlaştırmayla çakışmaz)
  const tstart = (e) => {
    const t = e.nativeEvent.touches || [];
    if (t.length !== 1) { g.tapOk = false; return; }
    g.tapOk = true; g.tt0 = Date.now(); g.tx0 = t[0].pageX; g.ty0 = t[0].pageY;
    if (st.s <= 1.01) ctr.current = { x: t[0].pageX - (e.nativeEvent.locationX - P.current.w / 2), y: t[0].pageY - (e.nativeEvent.locationY - P.current.h / 2) };
  };
  const tend = (e) => {
    const rest = e.nativeEvent.touches || [], ch = (e.nativeEvent.changedTouches || [])[0];
    if (!g.tapOk || rest.length || !ch) return;
    g.tapOk = false;
    if (Date.now() - g.tt0 > 300 || Math.hypot(ch.pageX - g.tx0, ch.pageY - g.ty0) > 10) return;
    const now = Date.now();
    if (now - g.lastTap < 300) { // çift dokunma: yakınlaş / uzaklaş
      clearTimeout(g.tapT); g.lastTap = 0;
      if (st.s > 1) set(1, 0, 0, true);
      else set(2.5, (1 - 2.5) * (g.tx0 - ctr.current.x), (1 - 2.5) * (g.ty0 - ctr.current.y), true);
    } else {
      g.lastTap = now;
      if (P.current.onTap && st.s <= 1.01) g.tapT = setTimeout(() => { g.lastTap = 0; P.current.onTap(); }, 300);
    }
  };
  useEffect(() => () => clearTimeout(g.tapT), []);
  return (
    <View {...pan.panHandlers} onTouchStart={tstart} onTouchEnd={tend} style={{ width: w, height: h, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      <Animated.Image source={{ uri }} style={{ width: w, height: h, transform: [{ translateX: tx }, { translateY: ty }, { scale: sc }] }} resizeMode="contain" />
    </View>
  );
}
function MediaImg({ id, style, contain, onPress, onLong }) {
  const [u, setU] = useState(mcache.get(id) || null);
  useEffect(() => { if (!u) loadMedia(id).then(setU).catch(() => {}); }, [id]);
  const tap = !!(onPress || onLong), box = tap ? { width: '100%', height: '100%', borderRadius: (StyleSheet.flatten(style) || {}).borderRadius } : style;
  const img = u ? <Image source={{ uri: u }} style={box} resizeMode={contain ? 'contain' : 'cover'} /> : <View style={[box, { backgroundColor: C.line, alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator color={C.accent} /></View>;
  return tap ? <TouchableOpacity style={style} onPress={onPress ? () => onPress(u) : undefined} onLongPress={onLong} delayLongPress={350}>{img}</TouchableOpacity> : img;
}
function Linkify({ text, style, onLong }) {
  const parts = String(text || '').split(/(https?:\/\/[^\s]+)/g);
  return <Text style={style}>{parts.map((p, i) => (/^https?:\/\//.test(p) ? <Text key={i} style={{ color: C.accent, textDecorationLine: 'underline' }} onPress={() => Linking.openURL(p).catch(() => {})} onLongPress={onLong}>{p}</Text> : p))}</Text>;
}
function Av({ club, size = 40 }) {
  return club.photo
    ? <Image source={{ uri: club.photo }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.line }} />
    : <View style={[s.pAv, { width: size, height: size, borderRadius: size / 2, marginVertical: 0 }]}><Text style={s.pLetter}>{String(club.name || '?')[0].toUpperCase()}</Text></View>;
}
const EMO = ['🏁', '🔥', '🚗', '🏍️', '💨', '⚡', '🛞', '🏆', '😎', '🤘', '👍', '😂', '❤️', '🛣️', '⛽', '🔧'];
function StickerSheet({ onPick, onClose }) {
  const [mine, setMine] = useState([]);
  useEffect(() => { AsyncStorage.getItem('@apexdrive_stickers').then((v) => v && setMine(JSON.parse(v))).catch(() => {}); }, []);
  const save = (n) => { setMine(n); AsyncStorage.setItem('@apexdrive_stickers', JSON.stringify(n)).catch(() => {}); };
  const add = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      if (r.canceled) return;
      const d = await shrink(r.assets[0].uri, 256, true);
      if (!d) return AlertX.alert('Çıkartma hazırlanamadı', 'Başka bir görsel dene.');
      save([d, ...mine].slice(0, 30));
    } catch {}
  };
  const del = (d) => AlertX.alert('Çıkartma silinsin mi?', '', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => save(mine.filter((x) => x !== d)) }]);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '70%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.sec}>Çıkartmalar</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <ScrollView>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{EMO.map((e) => <TouchableOpacity key={e} style={s.stkCell} onPress={() => onPick({ kind: 'sticker', body: e })}><Text style={{ fontSize: 34 }}>{e}</Text></TouchableOpacity>)}</View>
            <Text style={[s.itemSub, { marginTop: 16, marginBottom: 8 }]}>Çıkartmalarım (uzun basarak silebilirsin)</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <TouchableOpacity style={[s.stkCell, { backgroundColor: C.card }]} onPress={add}><Ionicons name="add" size={30} color={C.accent} /></TouchableOpacity>
              {mine.map((d) => <TouchableOpacity key={d.slice(-40)} style={s.stkCell} onPress={() => onPick({ kind: 'sticker', body: '', media: d, meta: 'img' })} onLongPress={() => del(d)}><Image source={{ uri: d }} style={{ width: 56, height: 56 }} resizeMode="contain" /></TouchableOpacity>)}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
function ClubMedia({ club, onClose }) {
  const [tab, setTab] = useState('image'), [rows, setRows] = useState([]), [big, setBig] = useState(null), [err, setErr] = useState(false);
  useEffect(() => {
    (async () => {
      setRows([]); setErr(false);
      try {
        const base = `club_posts?club_id=eq.${club.id}&order=created_at.desc&limit=80`;
        const r = tab === 'link' ? await api(`${base}&body=ilike.*http*&select=id,username,body,created_at`) : await api(`${base}&kind=eq.${tab}&select=id,username,created_at,meta`);
        const j = await r.json();
        if (!r.ok || !Array.isArray(j)) throw 0;
        setRows(tab === 'link' ? j.flatMap((p) => (String(p.body).match(/https?:\/\/[^\s]+/g) || []).map((u, i) => ({ id: p.id + '-' + i, url: u, username: p.username, created_at: p.created_at }))) : j);
      } catch { setErr(true); }
    })();
  }, [tab]);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Medya</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Chips opts={[['Fotoğraflar', 'image'], ['Dosyalar', 'file'], ['Linkler', 'link']]} val={tab} onPick={setTab} />
          {err && <Text style={s.hint}>Yüklenemedi. Sunucu güncellemesi (SQL) gerekiyor olabilir.</Text>}
          {!err && rows.length === 0 && <Text style={s.hint}>Burada henüz bir şey yok.</Text>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
            {tab === 'image' && rows.map((p, i) => <MediaImg key={p.id} id={p.id} style={{ width: '32%', aspectRatio: 1, borderRadius: 12 }} onPress={() => setBig({ items: rows.map((x) => ({ key: x.id, id: x.id })), i })} />)}
          </View>
          {tab === 'file' && rows.map((p) => (
            <TouchableOpacity key={p.id} style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 12 }]} onPress={() => openClubFile(p)}>
              <Ionicons name="document-text" size={28} color={C.accent} />
              <View style={{ flex: 1 }}><Text style={s.itemTitle} numberOfLines={1}>{fileMeta(p).name || 'Dosya'}</Text><Text style={s.itemSub}>{p.username} · {fmtSize(fileMeta(p).size || 0)}</Text></View>
            </TouchableOpacity>
          ))}
          {tab === 'link' && rows.map((p) => (
            <TouchableOpacity key={p.id} style={s.item} onPress={() => Linking.openURL(p.url).catch(() => {})}>
              <Text style={[s.itemTitle, { color: C.accent }]} numberOfLines={2}>{p.url}</Text><Text style={s.itemSub}>{p.username} · {fmtDate(p.created_at)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
        {big && <Gallery items={big.items} start={big.i} onClose={() => setBig(null)} />}
      </SafeAreaView>
    </Modal>
  );
}
const JT_OPTS = [['Serbest', 'open'], ['Onaylı', 'approval'], ['Davetle', 'invite']];
const JT_INFO = { open: 'Herkes doğrudan katılabilir.', approval: 'Katılmak için istek gönderilir, kurucu ve yöneticiler kabul eder.', invite: 'Sadece kurucu ve yöneticilerin davet ettikleri katılabilir. Listede kilit simgesiyle görünür.' };
function ClubSettings({ club, me, mem, setClub, bg, setBg, onClose, onChanged, onLeft }) {
  const R = useRel();
  const pickBg = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (r.canceled) return;
      const to = FileSystem.documentDirectory + `chatbg_${club.id}_${Date.now()}.jpg`;
      await FileSystem.copyAsync({ from: r.assets[0].uri, to });
      if (bg && bg.img) FileSystem.deleteAsync(bg.img, { idempotent: true }).catch(() => {});
      setBg({ img: to });
    } catch { AlertX.alert('Arka plan eklenemedi', 'Galeri iznini kontrol et.'); }
  };
  const clearBg = (b) => { if (bg && bg.img) FileSystem.deleteAsync(bg.img, { idempotent: true }).catch(() => {}); setBg(b); };
  const [muted, setMuted] = useState(null), [jr, setJr] = useState([]), [invName, setInvName] = useState('');
  useEffect(() => { rpc('club_mute_list').then((j) => setMuted(Array.isArray(j) ? j.some((x) => x.club_id === club.id) : null)); }, []);
  const [sel, setSel] = useState(null), [media, setMedia] = useState(false), [nm, setNm] = useState(club.name), [ab, setAb] = useState(club.about || '');
  const isOwner = club.owner === me.username, mine = mem.find((m) => m.username === me.username), isAdmin = !!mine && mine.role === 'admin', isM = !!mine || isOwner;
  const can = (m) => m.username !== me.username && m.username !== club.owner && (isOwner || (isAdmin && m.role !== 'admin'));
  const staff = isOwner || isAdmin;
  const loadJr = async () => { try { const r = await api(`club_join?club_id=eq.${club.id}&select=username,kind&order=created_at.desc`); const j = r.ok ? await r.json() : []; setJr(Array.isArray(j) ? j : []); } catch {} };
  useEffect(() => { if (staff) loadJr(); }, [staff]);
  const joinFail = () => AlertX.alert('İşlem yapılamadı', 'İnternetini kontrol et. Sorun sürerse sunucuda katılım güncellemesi (SQL) eksik olabilir.');
  const sendInvite = async () => {
    const u = invName.trim().toLowerCase();
    if (!u) return;
    const r = await rpc('club_invite', { p_club: club.id, p_username: u });
    if (typeof r !== 'string') return joinFail();
    if (r === 'notfound') return AlertX.alert('Kullanıcı bulunamadı', 'Kullanıcı adını kontrol et.');
    if (r === 'member') return AlertX.alert('Zaten üye', u);
    if (r === 'joined') AlertX.alert('Kulübe eklendi', `${u} katılma isteği göndermişti, üye yapıldı.`);
    setInvName(''); loadJr(); onChanged();
  };
  const answerReq = async (u, acc) => { const r = await rpc('club_join_respond', { p_club: club.id, p_username: u, p_accept: acc }); if (typeof r !== 'string') joinFail(); loadJr(); onChanged(); };
  const cancelJoin = async (u) => { const r = await rpc('club_join_cancel', { p_club: club.id, p_username: u }); if (typeof r !== 'string') joinFail(); loadJr(); };
  const names = (a) => a.map(encodeURIComponent).join(',');
  const patchClub = async (patch) => {
    try {
      const r = await api(`clubs?id=eq.${club.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) });
      if (r.status === 409) return AlertX.alert('Bu kulüp adı alınmış', 'Başka bir ad dene.');
      if (!r.ok) return AlertX.alert('Kaydedilemedi', patch.photo !== undefined || patch.join_type !== undefined || patch.preview !== undefined ? 'Sunucuda kulüp güncellemesi (SQL) eksik olabilir.' : 'Tekrar dene.');
      setClub({ ...club, ...patch });
    } catch { AlertX.alert('Kaydedilemedi', 'Bağlantını kontrol et.'); }
  };
  const pickPhoto = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: true, aspect: [1, 1] });
      if (r.canceled) return;
      const d = await shrink(r.assets[0].uri, 320);
      if (d) patchClub({ photo: d }); else AlertX.alert('Fotoğraf hazırlanamadı', 'Başka bir fotoğraf dene.');
    } catch {}
  };
  const roleOp = async (list, role) => {
    try {
      const r = await api(`club_members?club_id=eq.${club.id}&username=in.(${names(list)})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ role }) });
      if (!r.ok) AlertX.alert('İşlem yapılamadı', 'Sunucuda kulüp güncellemesi (SQL) eksik olabilir.');
    } catch {}
    setSel(null); onChanged();
  };
  const kick = (list) => AlertX.alert('Kulüpten çıkarılsın mı?', list.length > 1 ? `${list.length} üye çıkarılacak.` : list[0], [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Çıkar', style: 'destructive', onPress: async () => { try { await api(`club_members?club_id=eq.${club.id}&username=in.(${names(list)})`, { method: 'DELETE' }); } catch {} setSel(null); onChanged(); } }]);
  const manage = (m) => AlertX.alert(m.username, m.role === 'admin' ? 'Yönetici' : 'Üye', [
    ...(isOwner ? [m.role === 'admin' ? { text: 'Yöneticiliği kaldır', onPress: () => roleOp([m.username], 'member') } : { text: 'Yönetici yap', onPress: () => roleOp([m.username], 'admin') }] : []),
    { text: 'Kulüpten çıkar', style: 'destructive', onPress: () => kick([m.username]) },
    { text: 'Vazgeç', style: 'cancel' },
  ]);
  const leave = () => AlertX.alert('Kulüpten ayrılmak istiyor musun?', club.name, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Ayrıl', style: 'destructive', onPress: async () => { try { await api(`club_members?club_id=eq.${club.id}&username=eq.${me.username}`, { method: 'DELETE' }); } catch {} onLeft(); } }]);
  const del = () => AlertX.alert('Kulüp silinsin mi?', 'Tüm mesajlar ve üyelikler silinir. Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: async () => { try { await api(`clubs?id=eq.${club.id}`, { method: 'DELETE' }); } catch {} onLeft(); } }]);
  const toggle = (u) => setSel((p) => (p.includes(u) ? p.filter((x) => x !== u) : [...p, u]));
  const chosen = sel || [];
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.title}>Kulüp ayarları</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <View style={{ alignItems: 'center', marginBottom: 14 }}>
            <TouchableOpacity disabled={!(isOwner || isAdmin)} onPress={pickPhoto}>
              <Av club={club} size={96} />
              {(isOwner || isAdmin) && <View style={s.camBadge}><Ionicons name="camera" size={16} color="#06101F" /></View>}
            </TouchableOpacity>
            {isOwner ? (
              <View style={{ width: '100%' }}>
                <TextInput style={[s.input, { textAlign: 'center', fontWeight: '800' }]} value={nm} onChangeText={setNm} maxLength={40} />
                <TextInput style={s.input} value={ab} onChangeText={setAb} placeholder="Kısa açıklama" placeholderTextColor={C.dim} maxLength={140} />
                {(nm.trim() !== club.name || ab.trim() !== (club.about || '')) && nm.trim().length >= 3 && <TouchableOpacity style={s.btn} onPress={() => patchClub({ name: nm.trim(), about: ab.trim() })}><Text style={s.btnText}>Kaydet</Text></TouchableOpacity>}
              </View>
            ) : (<View style={{ alignItems: 'center' }}><Text style={[s.name, { marginTop: 10 }]}>{club.name}</Text>{!!club.about && <Text style={s.itemSub}>{club.about}</Text>}</View>)}
          </View>
          {isOwner && (
            <View style={s.item}>
              <Text style={s.itemTitle}>Katılım türü</Text><Text style={s.itemSub}>{JT_INFO[club.join_type || 'open']}</Text>
              <Chips opts={JT_OPTS} val={club.join_type || 'open'} onPick={(v) => patchClub({ join_type: v })} />
              <Text style={[s.itemTitle, { marginTop: 16 }]}>Katılmadan mesajları görme</Text><Text style={s.itemSub}>{club.preview ? 'Üye olmayanlar mesajları okuyabilir, yazamaz.' : 'Mesajları sadece üyeler görür.'}</Text>
              <Chips opts={[['Kapalı', false], ['Açık', true]]} val={!!club.preview} onPick={(v) => patchClub({ preview: v })} />
            </View>
          )}
          {isM && muted !== null && (
            <TouchableOpacity style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 12 }]} onPress={() => { const v = !muted; setMuted(v); rpc('club_mute_set', { p_club: club.id, p_muted: v }); }}>
              <Ionicons name={muted ? 'notifications-off' : 'notifications'} size={24} color={C.accent} /><Text style={[s.itemTitle, { flex: 1 }]}>Kulüp bildirimleri</Text><Text style={s.itemSub}>{muted ? 'Sessiz' : 'Açık'}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 12 }]} onPress={() => setMedia(true)}>
            <Ionicons name="images" size={24} color={C.accent} /><Text style={[s.itemTitle, { flex: 1 }]}>Medya, dosya ve linkler</Text><Ionicons name="chevron-forward" size={20} color={C.dim} />
          </TouchableOpacity>
          <View style={s.item}>
            <Text style={s.itemTitle}>Sohbet arka planı</Text><Text style={s.itemSub}>Sadece senin telefonunda görünür.</Text>
            <Chips opts={[['Yok', -1], ...THEMES.map((c, i) => [['Lacivert', 'Mor', 'Kırmızı', 'Yeşil'][i], i])]} val={bg ? (bg.c != null ? THEMES.indexOf(bg.c) : -2) : -1} onPick={(i) => clearBg(i < 0 ? null : { c: THEMES[i] })} />
            <TouchableOpacity style={[s.fpill, { alignSelf: 'flex-start', marginTop: 10 }]} onPress={pickBg}><Ionicons name="image" size={16} color={C.text} /><Text style={s.navText}>{bg && bg.img ? 'Başka fotoğraf seç' : 'Galeriden seç'}</Text></TouchableOpacity>
          </View>
          {staff && club.join_type === 'invite' && (
            <View style={s.item}>
              <Text style={s.itemTitle}>Kullanıcı davet et</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                <TextInput style={[s.input, { flex: 1, marginTop: 0, padding: 12 }]} value={invName} onChangeText={setInvName} placeholder="kullanıcı adı" placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false} />
                <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={sendInvite}><Ionicons name="send" size={18} color="#06101F" /></TouchableOpacity>
              </View>
            </View>
          )}
          {staff && jr.some((x) => x.kind === 'request') && <Text style={s.sec}>Katılma istekleri ({jr.filter((x) => x.kind === 'request').length})</Text>}
          {staff && jr.filter((x) => x.kind === 'request').map((x) => (
            <PersonRow key={x.username} name={x.username} right={
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={() => answerReq(x.username, true)}><Text style={[s.navText, { color: '#06101F' }]}>Kabul</Text></TouchableOpacity>
                <TouchableOpacity style={s.fpill} onPress={() => answerReq(x.username, false)}><Ionicons name="close" size={16} color={C.text} /></TouchableOpacity>
              </View>
            } />
          ))}
          {staff && jr.some((x) => x.kind === 'invite') && <Text style={s.sec}>Bekleyen davetler</Text>}
          {staff && jr.filter((x) => x.kind === 'invite').map((x) => <PersonRow key={x.username} name={x.username} right={<TouchableOpacity style={s.fpill} onPress={() => cancelJoin(x.username)}><Text style={s.navText}>İptal</Text></TouchableOpacity>} />)}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={s.sec}>Üyeler ({mem.length})</Text>
            {(isOwner || isAdmin) && <TouchableOpacity onPress={() => setSel(sel ? null : [])}><Text style={{ color: C.accent, fontWeight: '700' }}>{sel ? 'Bitti' : 'Seç'}</Text></TouchableOpacity>}
          </View>
          {mem.map((m) => (
            <View key={m.username} style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 10 }]}>
              {sel && <TouchableOpacity disabled={!can(m)} onPress={() => toggle(m.username)} style={[s.chk, chosen.includes(m.username) && { backgroundColor: C.accent, borderColor: C.accent }, !can(m) && { opacity: 0.25 }]}>{chosen.includes(m.username) && <Ionicons name="checkmark" size={16} color="#06101F" />}</TouchableOpacity>}
              <View style={[s.pAv, { width: 40, height: 40, borderRadius: 20, marginVertical: 0 }]}><Text style={s.pLetter}>{m.username[0].toUpperCase()}</Text></View>
              <View style={{ flex: 1 }}>
                <Text style={s.itemTitle}>{m.username}{m.username === club.owner ? '  👑' : m.role === 'admin' ? '  ★' : ''}</Text>
                <Text style={s.itemSub}>{m.username === club.owner ? 'Kurucu' : m.role === 'admin' ? 'Yönetici' : m.car_brand ? `${m.car_brand} ${m.car_model}` : 'Üye'}</Text>
              </View>
              {m.username !== me.username && !sel && <FriendBtn rel={R.rel(m.username)} onAdd={() => R.act('friend_request', { p_username: m.username })} onAccept={() => R.act('friend_respond', { p_username: m.username, p_accept: true })} />}
              {can(m) && !sel && <TouchableOpacity onPress={() => manage(m)} style={{ padding: 6 }}><Ionicons name="ellipsis-horizontal" size={22} color={C.text} /></TouchableOpacity>}
            </View>
          ))}
          {sel && chosen.length > 0 && (
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
              {isOwner && <TouchableOpacity style={[s.btn, { flex: 1, marginTop: 0 }]} onPress={() => roleOp(chosen, 'admin')}><Text style={s.btnText}>Yönetici yap</Text></TouchableOpacity>}
              <TouchableOpacity style={[s.btn, { flex: 1, marginTop: 0, backgroundColor: '#FF453A22' }]} onPress={() => kick(chosen)}><Text style={[s.btnText, { color: '#FF6B6B' }]}>Çıkar ({chosen.length})</Text></TouchableOpacity>
            </View>
          )}
          {isM && !isOwner && <TouchableOpacity style={[s.btn, { backgroundColor: '#FF453A22' }]} onPress={leave}><Text style={[s.btnText, { color: '#FF6B6B' }]}>Kulüpten ayrıl</Text></TouchableOpacity>}
          {isOwner && <TouchableOpacity style={[s.btn, { backgroundColor: '#FF453A22' }]} onPress={del}><Text style={[s.btnText, { color: '#FF6B6B' }]}>Kulübü sil</Text></TouchableOpacity>}
        </ScrollView>
        {media && <ClubMedia club={club} onClose={() => setMedia(false)} />}
      </SafeAreaView>
    </Modal>
  );
}
const canEditMsg = (p, me) => p.username === me.username && (p.kind || 'text') === 'text' && Date.now() - new Date(p.created_at).getTime() <= 900000;
const pinText = (p) => { const k = p.kind || 'text'; return k === 'image' ? '📷 Fotoğraf' : k === 'sticker' ? 'Çıkartma' : k === 'file' ? fileMeta(p).name || 'Dosya' : p.body; };
function PinBar({ pin, onGo, onClose }) {
  return (
    <TouchableOpacity style={s.pinBar} onPress={onGo}>
      <Ionicons name="pin" size={18} color={C.accent} />
      <View style={{ flex: 1 }}><Text style={[s.itemSub, { color: C.accent }]}>{pin.username} · sabitlenen mesaj</Text><Text style={s.itemTitle} numberOfLines={1}>{pinText(pin)}</Text></View>
      <TouchableOpacity onPress={onClose} style={{ padding: 6 }}><Ionicons name="close" size={18} color={C.dim} /></TouchableOpacity>
    </TouchableOpacity>
  );
}
function useKbd() {
  const [h, setH] = useState(0);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const a = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => setH(e.endCoordinates.height));
    const b = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setH(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  return h;
}
// ---- Kulüp buluşmaları (etkinlik + katılım) ----
const fmtEv = (iso) => new Date(iso).toLocaleString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const hm = (iso) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fmtHM = (v) => { const x = v.replace(/\D/g, '').slice(0, 4); return x.length > 2 ? `${x.slice(0, 2)}:${x.slice(2)}` : x; };
// "Katılıyorum" dediğin yaklaşan buluşmalar için 1 saat önce hatırlatma kurar; silinen ya da değişenleri temizler
async function syncEventReminders(club, events, rsvps, me) {
  try {
    const pre = `ev-${club.id}-`, want = new Map();
    events.forEach((e) => {
      const mine = rsvps.find((r) => r.event_id === e.id && r.username === me.username), at = new Date(e.starts_at).getTime() - 3600000;
      if (mine && mine.going && at > Date.now()) want.set(pre + e.id, { e, at });
    });
    const all = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(all.filter((n) => String(n.identifier).startsWith(pre) && !want.has(n.identifier)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
    if (!want.size) return;
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Hatırlatmalar', importance: Notifications.AndroidImportance.HIGH });
    for (const [id, { e, at }] of want) {
      await Notifications.scheduleNotificationAsync({ identifier: id, content: { title: 'Kulüp buluşması', body: `${e.title} · ${club.name} · 1 saat sonra` }, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(at) } });
    }
  } catch {}
}
function EventForm({ init, onSave, onClose }) {
  const kb = useKbd(), [f, setF] = useState(init);
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const submit = () => {
    const title = f.title.trim(), d = parseDate(f.date), m = /^(\d{2}):(\d{2})$/.exec(f.time || '');
    if (!title) return AlertX.alert('Eksik bilgi', 'Etkinliğin adını yaz.');
    if (!d) return AlertX.alert('Geçersiz tarih', 'Tarihi GG.AA.YYYY olarak yaz.');
    if (!m || +m[1] > 23 || +m[2] > 59) return AlertX.alert('Geçersiz saat', 'Saati SS:DD olarak yaz (örn. 14:30).');
    d.setHours(+m[1], +m[2], 0, 0);
    if (d.getTime() < Date.now()) return AlertX.alert('Geçmiş zaman', 'Gelecekte bir tarih ve saat seç.');
    onSave({ title, place: f.place.trim() || null, note: f.note.trim() || null, starts_at: d.toISOString() });
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end', paddingBottom: kb }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '90%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>{init.id ? 'Etkinliği düzenle' : 'Etkinlik ekle'}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <TextInput style={[s.input, { marginTop: 4 }]} value={f.title} onChangeText={(v) => set('title', v)} placeholder="Etkinlik adı (örn. Pazar sabah turu)" placeholderTextColor={C.dim} maxLength={80} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TextInput style={[s.input, { flex: 1, marginTop: 10 }]} value={f.date} onChangeText={(v) => set('date', fmtD(v))} placeholder="Tarih GG.AA.YYYY" placeholderTextColor={C.dim} keyboardType="number-pad" maxLength={10} />
              <TextInput style={[s.input, { flex: 1, marginTop: 10 }]} value={f.time} onChangeText={(v) => set('time', fmtHM(v))} placeholder="Saat SS:DD" placeholderTextColor={C.dim} keyboardType="number-pad" maxLength={5} />
            </View>
            <TextInput style={[s.input, { marginTop: 10 }]} value={f.place} onChangeText={(v) => set('place', v)} placeholder="Buluşma yeri (isteğe bağlı)" placeholderTextColor={C.dim} maxLength={120} />
            <TextInput style={[s.input, { marginTop: 10 }]} value={f.note} onChangeText={(v) => set('note', v)} placeholder="Not (isteğe bağlı)" placeholderTextColor={C.dim} maxLength={500} multiline />
            <TouchableOpacity style={s.btn} onPress={submit}><Text style={s.btnText}>Kaydet</Text></TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
function EventsSheet({ club, me, staff, evs, reload, onClose }) {
  const [form, setForm] = useState(null);
  useEffect(() => { reload(); }, []);
  const mineOf = (id) => { const r = evs.rs.find((x) => x.event_id === id && x.username === me.username); return r ? r.going : null; };
  const goingOf = (id) => evs.rs.filter((x) => x.event_id === id && x.going).map((x) => x.username);
  const rsvp = async (e, g) => {
    try {
      const r = mineOf(e.id) === g
        ? await api(`club_event_rsvps?event_id=eq.${e.id}&username=eq.${encodeURIComponent(me.username)}`, { method: 'DELETE' })
        : await api('club_event_rsvps?on_conflict=event_id,username', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ event_id: e.id, username: me.username, going: g }) });
      if (!r.ok) throw 0;
    } catch { AlertX.alert('İşlem yapılamadı', 'İnternetini kontrol edip tekrar dene.'); }
    reload();
  };
  const save = async (v, id) => {
    try {
      const r = id
        ? await api(`club_events?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(v) })
        : await api('club_events', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ...v, club_id: club.id, created_by: me.username }) });
      if (!r.ok) throw 0;
      setForm(null); reload();
    } catch { AlertX.alert('Kaydedilemedi', 'İnternetini kontrol et. Sorun sürerse sunucuda etkinlik güncellemesi (SQL) eksik olabilir.'); }
  };
  const del = (e) => AlertX.alert('Etkinlik silinsin mi?', e.title, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: async () => { try { await api(`club_events?id=eq.${e.id}`, { method: 'DELETE' }); } catch {} reload(); } }]);
  const evCard = (e, past) => {
    const mine = mineOf(e.id), ppl = goingOf(e.id);
    return (
      <View key={e.id} style={[s.item, past && { opacity: 0.6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <Text style={s.itemTitle}>{e.title}</Text>
            <Text style={[s.itemSub, { color: C.accent, fontWeight: '700' }]}>{fmtEv(e.starts_at)}</Text>
            {!!e.place && <Text style={s.itemSub}>📍 {e.place}</Text>}
          </View>
          {staff && !past && <TouchableOpacity onPress={() => setForm({ id: e.id, title: e.title, date: fmtOut(new Date(e.starts_at)), time: hm(e.starts_at), place: e.place || '', note: e.note || '' })} style={{ padding: 6 }}><Ionicons name="create-outline" size={20} color={C.dim} /></TouchableOpacity>}
          {staff && <TouchableOpacity onPress={() => del(e)} style={{ padding: 6 }}><Ionicons name="trash-outline" size={20} color={C.dim} /></TouchableOpacity>}
        </View>
        {!!e.note && <Text style={[s.itemSub, { color: C.text, marginTop: 6 }]}>{e.note}</Text>}
        <Text style={[s.itemSub, { marginTop: 8 }]}>{ppl.length} kişi katılıyor{ppl.length ? `: ${ppl.slice(0, 5).join(', ')}${ppl.length > 5 ? ` +${ppl.length - 5}` : ''}` : ''}</Text>
        {!past && <Chips opts={[['Katılıyorum', true], ['Katılmıyorum', false]]} val={mine} onPick={(g) => rsvp(e, g)} />}
      </View>
    );
  };
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Etkinlikler</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>{club.name}</Text>
          {staff && <TouchableOpacity style={[s.btn, { marginTop: 14 }]} onPress={() => setForm({ id: null, title: '', date: '', time: '', place: '', note: '' })}><Text style={s.btnText}>Etkinlik ekle</Text></TouchableOpacity>}
          {evs.err && <Text style={s.hint}>Etkinlikler yüklenemedi. Sunucuda etkinlik güncellemesi (SQL) eksik olabilir.</Text>}
          {!evs.err && evs.up.length === 0 && <Text style={s.hint}>Yaklaşan etkinlik yok.{staff ? '' : ' Etkinlikleri kulüp yöneticileri ekler.'}</Text>}
          <View style={{ marginTop: 14 }}>{evs.up.map((e) => evCard(e, false))}</View>
          {evs.past.length > 0 && <Text style={s.sec}>Geçmiş</Text>}
          {evs.past.map((e) => evCard(e, true))}
        </ScrollView>
        {form && <EventForm init={form} onSave={(v) => save(v, form.id)} onClose={() => setForm(null)} />}
      </SafeAreaView>
    </Modal>
  );
}
function ClubRank({ club, mem, me, onClose }) {
  const nk = monthKey(new Date()), [tab, setTab] = useState('in'), [lg, setLg] = useState(null);
  useEffect(() => { if (tab === 'lig' && lg === null) rpc('club_league', { p_month: nk }).then((j) => setLg(Array.isArray(j) ? j : 'err')); }, [tab]);
  const list = mem.map((m) => ({ u: m.username, km: m.month_key === nk ? m.month_km || 0 : 0 })).sort((a, b) => b.km - a.km);
  const row = (key, rank, title, sub, km, mine) => (
    <View key={key} style={[s.item, { flexDirection: 'row', alignItems: 'center' }, mine && { borderWidth: 1, borderColor: C.accent }]}>
      <Text style={s.rank}>{rank}</Text>
      <View style={{ flex: 1 }}><Text style={s.itemTitle}>{title}</Text>{!!sub && <Text style={s.itemSub}>{sub}</Text>}</View>
      <Text style={s.itemTitle}>{km.toFixed(1)} <Text style={s.itemSub}>km</Text></Text>
    </View>
  );
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Sıralama</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>{club.name}</Text>
          <Chips opts={[['Kulüp içi', 'in'], ['Kulüpler arası lig', 'lig']]} val={tab} onPick={setTab} />
          <Text style={[s.itemSub, { marginVertical: 12 }]}>{"Bu ayın km sıralaması. Her ayın 1'inde sıfırlanır."}</Text>
          {tab === 'in' && list.map((x, i) => row(x.u, i + 1, x.u, '', x.km, x.u === me.username))}
          {tab === 'lig' && lg === null && <ActivityIndicator color={C.accent} />}
          {tab === 'lig' && lg === 'err' && <Text style={s.hint}>Lig yüklenemedi. Sunucuda kulüp ligi güncellemesi (SQL) eksik olabilir.</Text>}
          {tab === 'lig' && Array.isArray(lg) && lg.map((c, i) => row(c.club_id, i + 1, c.name, `${c.members} üye`, c.km || 0, String(c.club_id) === String(club.id)))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
function ClubView({ club: club0, me, onBack }) {
  const [club, setClub] = useState(club0), [mem, setMem] = useState([]), [posts, setPosts] = useState([]), [pin, setPin] = useState(null), [txt, setTxt] = useState(''), [edit, setEdit] = useState(null);
  const [stk, setStk] = useState(false), [att, setAtt] = useState(false), [set, setSet] = useState(false), [big, setBig] = useState(null), [hl, setHl] = useState(null), [limit, setLimit] = useState(60), [jump, setJump] = useState(null);
  const [bg, setBgState] = useState(null), bgKey = '@apexdrive_chatbg_' + club0.id;
  useEffect(() => { AsyncStorage.getItem(bgKey).then((v) => v && setBgState(JSON.parse(v))).catch(() => {}); }, []);
  const setBg = (b) => { setBgState(b); if (b) AsyncStorage.setItem(bgKey, JSON.stringify(b)).catch(() => {}); else AsyncStorage.removeItem(bgKey).catch(() => {}); };
  const listRef = useRef(null), kb = useKbd(), [evs, setEvs] = useState({ up: [], past: [], rs: [], err: false }), [evOpen, setEvOpen] = useState(false), [rank, setRank] = useState(false);
  const staff = club.owner === me.username || mem.some((m) => m.username === me.username && m.role === 'admin');
  const isM = mem.some((m) => m.username === me.username) || club.owner === me.username;
  const load = async () => {
    try {
      let r = await api(`club_members?club_id=eq.${club.id}&select=username,role`);
      if (!r.ok) r = await api(`club_members?club_id=eq.${club.id}&select=username`);
      const ms = await r.json(), ns = Array.isArray(ms) ? ms.map((m) => m.username) : [];
      const pr = ns.length ? await (await api(`profiles?username=in.(${ns.map(encodeURIComponent).join(',')})&select=username,total_km,month_km,month_key,car_brand,car_model`)).json() : [];
      setMem(ns.length ? ms.map((m) => ({ ...m, ...((Array.isArray(pr) ? pr : []).find((p) => p.username === m.username) || {}) })).sort((a, b) => (b.total_km || 0) - (a.total_km || 0)) : []);
      const base = `club_posts?club_id=eq.${club.id}&order=created_at.desc&limit=${limit}`;
      let q = await api(`${base}&select=id,username,body,created_at,kind,meta,pinned_at`);
      if (!q.ok) q = await api(`${base}&select=id,username,body,created_at,kind,meta`);
      if (!q.ok) q = await api(`${base}&select=id,username,body,created_at`);
      const pj = await q.json(); setPosts(Array.isArray(pj) ? pj : []);
      try {
        const pp = await (await api(`club_posts?club_id=eq.${club.id}&pinned_at=not.is.null&order=pinned_at.desc&limit=1&select=id,username,body,created_at,kind,meta,pinned_at`)).json();
        setPin(Array.isArray(pp) && pp[0] ? pp[0] : null);
      } catch {}
    } catch {}
  };
  useEffect(() => { load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, [limit]);
  const loadEvents = async () => {
    try {
      const cut = encodeURIComponent(new Date(Date.now() - 3 * 3600e3).toISOString()), base = `club_events?club_id=eq.${club.id}&select=id,title,place,note,starts_at,created_by`;
      const [u, p] = await Promise.all([api(`${base}&starts_at=gte.${cut}&order=starts_at.asc&limit=30`), api(`${base}&starts_at=lt.${cut}&order=starts_at.desc&limit=5`)]);
      const up = u.ok ? await u.json() : null, past = p.ok ? await p.json() : null;
      if (!Array.isArray(up) || !Array.isArray(past)) return setEvs((x) => ({ ...x, err: true }));
      const ids = [...up, ...past].map((e) => e.id);
      let rs = [];
      if (ids.length) { const r = await api(`club_event_rsvps?event_id=in.(${ids.join(',')})&select=event_id,username,going`); const j = r.ok ? await r.json() : []; rs = Array.isArray(j) ? j : []; }
      setEvs({ up, past, rs, err: false });
      syncEventReminders(club, up, rs, me);
    } catch { setEvs((x) => ({ ...x, err: true })); }
  };
  useEffect(() => { if (isM) loadEvents(); }, [isM]);
  const goTo = (id) => {
    const i = posts.findIndex((x) => x.id === id);
    if (i < 0) { setJump(id); setLimit(400); return; }
    try { listRef.current && listRef.current.scrollToIndex({ index: i, animated: true, viewPosition: 0.5 }); } catch {}
    setHl(id); setTimeout(() => setHl(null), 1800);
  };
  useEffect(() => { if (jump && posts.some((p) => p.id === jump)) { const id = jump; setJump(null); setTimeout(() => goTo(id), 300); } }, [posts]);
  const send = async (row) => {
    const plain = !row.kind || row.kind === 'text';
    try {
      const r = await api('club_posts', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ club_id: club.id, username: me.username, body: row.body || '', ...(plain ? {} : { kind: row.kind, media: row.media, meta: row.meta }) }) });
      if (!r.ok) AlertX.alert('Gönderilemedi', plain ? 'Bağlantını kontrol et.' : 'Sunucuda kulüp güncellemesi (SQL) eksik olabilir.');
      else load();
    } catch { AlertX.alert('Gönderilemedi', 'Bağlantını kontrol et.'); }
  };
  const saveEdit = async () => {
    const t = txt.trim();
    if (!t || !edit) return;
    if (!canEditMsg(edit, me)) { AlertX.alert('Süre doldu', 'Mesaj yalnızca gönderildikten sonraki 15 dakika içinde düzenlenebilir.'); setEdit(null); setTxt(''); return; }
    try {
      let r = await api(`club_posts?id=eq.${edit.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ body: t, meta: 'edited' }) });
      if (!r.ok) r = await api(`club_posts?id=eq.${edit.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ body: t }) });
      if (!r.ok) AlertX.alert('Düzenlenemedi', 'Bağlantını kontrol et.');
    } catch {}
    setEdit(null); setTxt(''); load();
  };
  const sendText = () => { if (edit) return saveEdit(); if (txt.trim()) { send({ body: txt.trim() }); setTxt(''); } };
  const delMsg = (p) => AlertX.alert('Mesaj silinsin mi?', 'Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: async () => { try { await api(`club_posts?id=eq.${p.id}`, { method: 'DELETE' }); mcache.delete(p.id); } catch {} load(); } }]);
  const togglePin = async (p) => {
    try {
      const r = await api(`club_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ pinned_at: p.pinned_at ? null : new Date().toISOString() }) });
      if (!r.ok) AlertX.alert('Sabitlenemedi', 'Sunucuda kulüp güncellemesi (SQL) eksik olabilir.');
    } catch {}
    load();
  };
  const msgMenu = (p) => {
    const k = p.kind || 'text', btns = [{ text: p.pinned_at ? 'Sabitlemeyi kaldır' : 'Sabitle', onPress: () => togglePin(p) }];
    if (canEditMsg(p, me)) btns.push({ text: 'Düzenle', onPress: () => { setEdit(p); setTxt(p.body); } });
    if (p.username === me.username || staff) btns.push({ text: 'Sil', style: 'destructive', onPress: () => delMsg(p) });
    btns.push({ text: 'Vazgeç', style: 'cancel' });
    AlertX.alert(p.username, k === 'text' ? String(p.body).slice(0, 80) + (p.username === me.username && !canEditMsg(p, me) ? '\n(Düzenleme süresi 15 dk idi)' : '') : '', btns);
  };
  const sendPhoto = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
      if (r.canceled) return;
      const d = await shrink(r.assets[0].uri, 1000);
      if (!d || d.length > 1.4e6) return AlertX.alert('Fotoğraf gönderilemedi', 'Fotoğraf hazırlanamadı ya da çok büyük.');
      send({ kind: 'image', media: d });
    } catch {}
  };
  const sendFile = async () => {
    try {
      const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (r.canceled) return;
      const a = r.assets[0];
      if ((a.size || 0) > 1.2e6) return AlertX.alert('Dosya çok büyük', 'En fazla 1,2 MB gönderebilirsin.');
      const b = await FileSystem.readAsStringAsync(a.uri, { encoding: FileSystem.EncodingType.Base64 });
      send({ kind: 'file', media: b, meta: JSON.stringify({ name: a.name, size: a.size, mime: a.mimeType }) });
    } catch { AlertX.alert('Dosya gönderilemedi', 'Tekrar dene.'); }
  };
  const [jn, setJn] = useState(null);
  const loadJoin = async () => { try { const r = await api(`club_join?club_id=eq.${club.id}&username=eq.${encodeURIComponent(me.username)}&select=kind`); const j = r.ok ? await r.json() : []; setJn(Array.isArray(j) && j[0] ? j[0].kind : null); } catch {} };
  useEffect(() => { if (!isM) loadJoin(); }, [isM]);
  const joinFail = () => AlertX.alert('İşlem yapılamadı', 'İnternetini kontrol et. Sorun sürerse sunucuda katılım güncellemesi (SQL) eksik olabilir.');
  const join = async () => {
    const r = await rpc('club_join_request', { p_club: club.id });
    if (typeof r !== 'string') return joinFail();
    if (r === 'requested') AlertX.alert('İstek gönderildi', 'Kulüp yöneticileri kabul edince üye olacaksın.');
    else if (r === 'invited') AlertX.alert('Davetin var', 'Bu kulüp seni davet etmiş, daveti kabul edebilirsin.');
    else if (r === 'invite_only') AlertX.alert('Sadece davetle', 'Bu kulübe yalnızca davetle katılınır.');
    load(); loadJoin();
  };
  const answerInvite = async (ok) => { const r = await rpc('club_invite_respond', { p_club: club.id, p_accept: ok }); if (typeof r !== 'string') joinFail(); load(); loadJoin(); };
  const cancelReq = async () => { const r = await rpc('club_join_cancel', { p_club: club.id, p_username: me.username }); if (typeof r !== 'string') joinFail(); loadJoin(); };
  const openGallery = (id) => { // sohbetteki tüm fotoğraflar eskiden yeniye, dokunulandan açılır
    const imgs = posts.filter((x) => (x.kind || 'text') === 'image').reverse(), i = imgs.findIndex((x) => x.id === id);
    if (i >= 0) setBig({ items: imgs.map((x) => ({ key: x.id, id: x.id })), i });
  };
  const Bub = ({ p }) => {
    const mine = p.username === me.username, k = p.kind || 'text', lp = () => isM && msgMenu(p);
    const body = k === 'image' ? <MediaImg id={p.id} style={{ width: 220, height: 220, borderRadius: 14 }} onPress={() => openGallery(p.id)} onLong={lp} />
      : k === 'sticker' ? (p.meta === 'img' ? <MediaImg id={p.id} contain onLong={lp} style={{ width: 120, height: 120 }} /> : <Text style={{ fontSize: 56 }}>{p.body}</Text>)
      : k === 'file' ? (
        <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} onPress={() => openClubFile(p)} onLongPress={lp} delayLongPress={350}>
          <Ionicons name="document-text" size={28} color={C.accent} />
          <View style={{ maxWidth: 180 }}><Text style={s.itemTitle} numberOfLines={1}>{fileMeta(p).name || 'Dosya'}</Text><Text style={s.itemSub}>{fmtSize(fileMeta(p).size || 0)}</Text></View>
        </TouchableOpacity>
      ) : <Linkify text={p.body} onLong={lp} style={{ color: C.text, fontSize: 16 }} />;
    return (
      <TouchableOpacity activeOpacity={0.9} onLongPress={lp} delayLongPress={350} style={[s.bub, mine && { alignSelf: 'flex-end', backgroundColor: C.sel }, k === 'sticker' && { backgroundColor: 'transparent', padding: 0 }, hl === p.id && { borderWidth: 2, borderColor: C.accent }]}>
        <Text style={[s.itemSub, { color: C.accent, fontWeight: '700', marginBottom: 2 }]}>{p.username}</Text>
        {body}
        <Text style={[s.itemSub, { fontSize: 11, marginTop: 4, textAlign: 'right' }]}>{p.pinned_at ? '📌 ' : ''}{k === 'text' && p.meta === 'edited' ? 'düzenlendi · ' : ''}{fmtDate(p.created_at)}</Text>
      </TouchableOpacity>
    );
  };
  return (
    <View style={{ flex: 1, paddingBottom: kb }}>
      <View style={s.cvTop}>
        <TouchableOpacity onPress={onBack}><Ionicons name="chevron-back" size={28} color={C.accent} /></TouchableOpacity>
        <TouchableOpacity style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }} onPress={() => setSet(true)}>
          <Av club={club} size={40} />
          <View style={{ flex: 1 }}><Text style={s.itemTitle} numberOfLines={1}>{club.name}</Text><Text style={s.itemSub}>{mem.length} üye</Text></View>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setRank(true)} style={{ padding: 6 }}><Ionicons name="trophy-outline" size={24} color={C.text} /></TouchableOpacity>
        {isM && <TouchableOpacity onPress={() => setEvOpen(true)} style={{ padding: 6 }}><Ionicons name="calendar-outline" size={24} color={C.text} /></TouchableOpacity>}
        <TouchableOpacity onPress={() => setSet(true)} style={{ padding: 6 }}><Ionicons name="settings-outline" size={24} color={C.text} /></TouchableOpacity>
      </View>
      {isM && evs.up[0] && (
        <TouchableOpacity style={s.pinBar} onPress={() => setEvOpen(true)}>
          <Ionicons name="calendar" size={18} color={C.accent} />
          <View style={{ flex: 1 }}><Text style={[s.itemSub, { color: C.accent }]}>Sıradaki buluşma · {fmtEv(evs.up[0].starts_at)}</Text><Text style={s.itemTitle} numberOfLines={1}>{evs.up[0].title}</Text></View>
          <Ionicons name="chevron-forward" size={18} color={C.dim} />
        </TouchableOpacity>
      )}
      {pin && <PinBar pin={pin} onGo={() => goTo(pin.id)} onClose={() => togglePin(pin)} />}
      {!isM && (
        <View style={{ margin: 14 }}>
          {jn === 'invite' ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity style={[s.btn, { flex: 1, width: undefined, marginTop: 0 }]} onPress={() => answerInvite(true)}><Text style={s.btnText}>Daveti kabul et</Text></TouchableOpacity>
              <TouchableOpacity style={[s.btn, { flex: 1, width: undefined, marginTop: 0, backgroundColor: C.card }]} onPress={() => answerInvite(false)}><Text style={[s.btnText, { color: C.text }]}>Reddet</Text></TouchableOpacity>
            </View>
          ) : jn === 'request' ? (
            <TouchableOpacity style={[s.btn, { marginTop: 0, backgroundColor: C.card }]} onPress={cancelReq}><Text style={[s.btnText, { color: C.text }]}>İstek gönderildi · Geri çek</Text></TouchableOpacity>
          ) : club.join_type === 'invite' ? (
            <Text style={[s.itemSub, { textAlign: 'center' }]}>🔒 Bu kulübe sadece davetle katılınır.</Text>
          ) : (
            <TouchableOpacity style={[s.btn, { marginTop: 0 }]} onPress={join}><Text style={s.btnText}>{club.join_type === 'approval' ? 'Katılma isteği gönder' : 'Kulübe katıl'}</Text></TouchableOpacity>
          )}
        </View>
      )}
      <View style={{ flex: 1 }}>
      {bg && bg.c && <View style={[StyleSheet.absoluteFill, { backgroundColor: bg.c }]} />}
      {bg && bg.img && <Image source={{ uri: bg.img }} style={StyleSheet.absoluteFill} resizeMode="cover" />}
      {bg && bg.img && <View style={[StyleSheet.absoluteFill, { backgroundColor: '#0006' }]} />}
      <FlatList ref={listRef} inverted data={posts} extraData={hl} keyExtractor={(p) => String(p.id)} contentContainerStyle={{ padding: 14 }}
        onScrollToIndexFailed={(info) => { listRef.current && listRef.current.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true }); setTimeout(() => { try { listRef.current && listRef.current.scrollToIndex({ index: info.index, animated: true, viewPosition: 0.5 }); } catch {} }, 350); }}
        ListEmptyComponent={<Text style={[s.hint, { transform: [{ scaleY: -1 }] }]}>{isM || club.preview ? 'Henüz mesaj yok.' : 'Mesajları kulübe katıldıktan sonra görebilirsin.'}</Text>} renderItem={({ item }) => <Bub p={item} />} />
      </View>
      {isM && (
        <View>
          {edit && (
            <View style={s.editBar}>
              <Ionicons name="create" size={16} color={C.accent} />
              <Text style={[s.itemSub, { flex: 1 }]} numberOfLines={1}>Mesajı düzenliyorsun: {edit.body}</Text>
              <TouchableOpacity onPress={() => { setEdit(null); setTxt(''); }}><Ionicons name="close" size={18} color={C.dim} /></TouchableOpacity>
            </View>
          )}
          <View style={s.cvBar}>
            {!edit && <TouchableOpacity onPress={() => setAtt(true)} style={s.cvIc}><Ionicons name="attach" size={24} color={C.dim} /></TouchableOpacity>}
            <TextInput style={s.cvIn} value={txt} onChangeText={setTxt} placeholder="Mesaj yaz" placeholderTextColor={C.dim} maxLength={500} multiline />
            {!edit && <TouchableOpacity onPress={() => setStk(true)} style={s.cvIc}><Ionicons name="happy-outline" size={24} color={C.dim} /></TouchableOpacity>}
            <TouchableOpacity onPress={sendText} style={[s.cvIc, { backgroundColor: C.accent }]}><Ionicons name={edit ? 'checkmark' : 'send'} size={18} color="#06101F" /></TouchableOpacity>
          </View>
        </View>
      )}
      {att && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setAtt(false)}>
          <TouchableOpacity activeOpacity={1} style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }} onPress={() => setAtt(false)}>
            <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20 }}>
              <Text style={s.sec}>Ne göndermek istersin?</Text>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                {[['image', 'Fotoğraf', sendPhoto], ['document-text', 'Dosya', sendFile]].map(([ic, l, fn]) => (
                  <TouchableOpacity key={l} style={[s.card, { alignItems: 'center', paddingVertical: 22 }]} onPress={() => { setAtt(false); setTimeout(fn, 250); }}>
                    <Ionicons name={ic} size={34} color={C.accent} /><Text style={[s.itemTitle, { marginTop: 8 }]}>{l}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </TouchableOpacity>
        </Modal>
      )}
      {stk && <StickerSheet onClose={() => setStk(false)} onPick={(r) => { setStk(false); send(r); }} />}
      {set && <ClubSettings club={club} me={me} mem={mem} setClub={setClub} bg={bg} setBg={setBg} onClose={() => setSet(false)} onChanged={load} onLeft={() => { setSet(false); onBack(); }} />}
      {rank && <ClubRank club={club} mem={mem} me={me} onClose={() => setRank(false)} />}
      {evOpen && <EventsSheet club={club} me={me} staff={staff} evs={evs} reload={loadEvents} onClose={() => setEvOpen(false)} />}
      {big && <Gallery items={big.items} start={big.i} onClose={() => setBig(null)} />}
    </View>
  );
}
// ---- Karşılıklı arkadaşlık (istek + onay). Sunucudaki friend_* fonksiyonlarıyla çalışır ----
const rpc = async (fn, args = {}) => {
  try { const r = await api(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) }); return r.ok ? await r.json() : null; } catch { return null; }
};
// ---- Anlık bildirim (push): telefonun Firebase kimliğini sunucuya kaydeder ----
async function registerPush() {
  try {
    if (Platform.OS !== 'android' || !online) return;
    const perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return;
    await Notifications.setNotificationChannelAsync('default', { name: 'Hatırlatmalar', importance: Notifications.AndroidImportance.HIGH });
    const tk = await Notifications.getDevicePushTokenAsync();
    if (tk && tk.data) await rpc('push_register', { p_token: String(tk.data) });
  } catch {}
}
async function unregisterPush() {
  try {
    if (Platform.OS !== 'android') return;
    const tk = await Notifications.getDevicePushTokenAsync();
    if (tk && tk.data) await rpc('push_unregister', { p_token: String(tk.data) });
  } catch {}
}
function useRel() {
  const [list, setList] = useState(null);
  const load = async () => { const j = await rpc('friend_list'); setList(Array.isArray(j) ? j : 'err'); };
  useEffect(() => { load(); }, []);
  const rel = (u) => (Array.isArray(list) ? (list.find((x) => x.uname === u) || {}).rel : undefined);
  const act = async (fn, args) => {
    const r = await rpc(fn, args);
    if (typeof r !== 'string') AlertX.alert('İşlem yapılamadı', 'İnternetini kontrol et. Sorun sürerse sunucuda arkadaşlık güncellemesi (SQL) eksik olabilir.');
    else if (r === 'limit') AlertX.alert('Çok fazla istek', 'Bekleyen istek sayın üst sınıra ulaştı. Birkaçı kabul edilince tekrar dene.');
    else if (r === 'notfound') AlertX.alert('Kullanıcı bulunamadı', 'Bu kullanıcı artık yok.');
    await load();
    return r;
  };
  return { list, rel, act };
}
function FriendBtn({ rel, onAdd, onAccept }) {
  if (rel === 'friend') return <View style={s.fpill}><Ionicons name="checkmark-circle" size={16} color="#34C759" /><Text style={s.navText}>Arkadaş</Text></View>;
  if (rel === 'outgoing') return <View style={s.fpill}><Ionicons name="time" size={16} color={C.dim} /><Text style={[s.navText, { color: C.dim }]}>Gönderildi</Text></View>;
  if (rel === 'incoming') return <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={onAccept}><Text style={[s.navText, { color: '#06101F' }]}>Kabul et</Text></TouchableOpacity>;
  return <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={onAdd}><Ionicons name="person-add" size={16} color="#06101F" /><Text style={[s.navText, { color: '#06101F' }]}>Ekle</Text></TouchableOpacity>;
}
const PersonRow = ({ name, line, right }) => (
  <View style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
    <View style={[s.pAv, { width: 40, height: 40, borderRadius: 20, marginVertical: 0 }]}><Text style={s.pLetter}>{name[0].toUpperCase()}</Text></View>
    <View style={{ flex: 1 }}><Text style={s.itemTitle}>{name}</Text>{!!line && <Text style={s.itemSub}>{line}</Text>}</View>
    {right}
  </View>
);
const lineOf = (x) => [x.car_brand ? `${x.car_brand} ${x.car_model}` : null, x.total_km != null ? `${Math.round(x.total_km)} km` : null].filter(Boolean).join(' · ');
function CompareSheet({ me, other, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    (async () => {
      try {
        const sel = 'username,total_km,top_speed,avg_speed,trips,month_km,month_key,car_brand,car_model', q = `username=in.(${[me, other].map(encodeURIComponent).join(',')})`;
        let r = await api(`profiles?${q}&select=${sel},avg_score,month_score`);
        if (!r.ok) r = await api(`profiles?${q}&select=${sel}`);
        const j = await r.json();
        setRows(Array.isArray(j) ? j : 'err');
      } catch { setRows('err'); }
    })();
  }, []);
  const nk = monthKey(new Date()), A = (Array.isArray(rows) && rows.find((x) => x.username === me)) || {}, B = (Array.isArray(rows) && rows.find((x) => x.username === other)) || {};
  const mo = (p, k) => (p.month_key === nk ? p[k] || 0 : 0);
  const lines = [['Bu ay km', mo(A, 'month_km'), mo(B, 'month_km'), 1], ['Bu ay puan', mo(A, 'month_km') > 0 ? A.month_score : null, mo(B, 'month_km') > 0 ? B.month_score : null, 0], ['Toplam km', A.total_km, B.total_km, 1], ['Top speed (km/s)', A.top_speed, B.top_speed, 0], ['Ort. hız (km/s)', A.avg_speed, B.avg_speed, 0], ['Sürüş sayısı', A.trips, B.trips, 0], ['Ort. puan', A.avg_score, B.avg_score, 0]];
  const f = (v, n) => (v == null ? '—' : Number(v).toFixed(n));
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Karşılaştır</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          {rows === null && <ActivityIndicator color={C.accent} />}
          {rows === 'err' && <Text style={s.hint}>Veriler alınamadı. İnternetini kontrol et.</Text>}
          {Array.isArray(rows) && (
            <View style={s.card}>
              <View style={{ flexDirection: 'row', marginBottom: 8 }}>
                <View style={{ flex: 1, alignItems: 'center' }}><Text style={s.itemTitle} numberOfLines={1}>{me}</Text><Text style={s.itemSub} numberOfLines={1}>{A.car_brand ? `${A.car_brand} ${A.car_model}` : ''}</Text></View>
                <View style={{ flex: 1, alignItems: 'center' }}><Text style={s.itemTitle} numberOfLines={1}>{other}</Text><Text style={s.itemSub} numberOfLines={1}>{B.car_brand ? `${B.car_brand} ${B.car_model}` : ''}</Text></View>
              </View>
              {lines.map(([l, a, b, n]) => {
                const win = a != null && b != null && a !== b ? (a > b ? 'a' : 'b') : null;
                return (
                  <View key={l} style={{ paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line }}>
                    <Text style={[s.itemSub, { textAlign: 'center', marginTop: 0 }]}>{l}</Text>
                    <View style={{ flexDirection: 'row', marginTop: 4 }}>
                      <Text style={{ flex: 1, textAlign: 'center', fontSize: 22, fontWeight: '800', color: win === 'a' ? C.accent : C.text }}>{f(a, n)}</Text>
                      <Text style={{ flex: 1, textAlign: 'center', fontSize: 22, fontWeight: '800', color: win === 'b' ? C.accent : C.text }}>{f(b, n)}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}
function FriendsScreen({ me, onClose, onChanged }) {
  const R = useRel(), [q, setQ] = useState(''), [res, setRes] = useState(null), [busy, setBusy] = useState(false), [cmp, setCmp] = useState(null);
  const run = async (fn, args) => { await R.act(fn, args); onChanged && onChanged(); };
  const search = async () => {
    const k = q.trim().toLowerCase().replace(/[^a-z0-9_.]/g, '');
    if (k.length < 2) return AlertX.alert('En az 2 harf yaz', 'Aramak için kullanıcı adının bir kısmını yaz.');
    setBusy(true);
    try {
      const r = await api(`profiles?username=ilike.*${k}*&select=username,car_brand,car_model,total_km&limit=20`);
      const j = r.ok ? await r.json() : null;
      setRes(Array.isArray(j) ? j.filter((x) => x.username !== me.username) : 'err');
    } catch { setRes('err'); }
    setBusy(false);
  };
  const remove = (u) => AlertX.alert('Arkadaşlıktan çıkarılsın mı?', u, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Çıkar', style: 'destructive', onPress: () => run('friend_remove', { p_username: u }) }]);
  const L = Array.isArray(R.list) ? R.list : [], by = (k) => L.filter((x) => x.rel === k);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Arkadaşlar</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
          {!online ? <Text style={s.itemSub}>Arkadaşlar için sunucu bağlantısı gerekli.</Text> : (
            <>
              <Text style={s.itemSub}>Kullanıcı adıyla ara ve istek gönder. Karşı taraf kabul edince arkadaş olursunuz.</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12, marginBottom: 6 }}>
                <TextInput style={[s.input, { flex: 1, marginTop: 0, padding: 12 }]} value={q} onChangeText={setQ} placeholder="kullanıcı adı ara" placeholderTextColor={C.dim} autoCapitalize="none" autoCorrect={false} onSubmitEditing={search} returnKeyType="search" />
                <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={search} disabled={busy}>{busy ? <ActivityIndicator color="#06101F" /> : <Ionicons name="search" size={18} color="#06101F" />}</TouchableOpacity>
              </View>
              {res === 'err' && <Text style={s.hint}>Arama yapılamadı. İnternetini kontrol et.</Text>}
              {Array.isArray(res) && res.length === 0 && <Text style={s.hint}>Kullanıcı bulunamadı.</Text>}
              {Array.isArray(res) && res.length > 0 && <Text style={s.sec}>Sonuçlar</Text>}
              {Array.isArray(res) && res.map((x) => <PersonRow key={x.username} name={x.username} line={lineOf(x)} right={<FriendBtn rel={R.rel(x.username)} onAdd={() => run('friend_request', { p_username: x.username })} onAccept={() => run('friend_respond', { p_username: x.username, p_accept: true })} />} />)}
              {R.list === 'err' && <Text style={s.hint}>Liste yüklenemedi. Sunucuda arkadaşlık güncellemesi (SQL) eksik olabilir.</Text>}
              {by('incoming').length > 0 && <Text style={s.sec}>İstekler ({by('incoming').length})</Text>}
              {by('incoming').map((x) => (
                <PersonRow key={x.uname} name={x.uname} line={lineOf(x)} right={
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={() => run('friend_respond', { p_username: x.uname, p_accept: true })}><Text style={[s.navText, { color: '#06101F' }]}>Kabul</Text></TouchableOpacity>
                    <TouchableOpacity style={s.fpill} onPress={() => run('friend_respond', { p_username: x.uname, p_accept: false })}><Ionicons name="close" size={16} color={C.text} /></TouchableOpacity>
                  </View>
                } />
              ))}
              {by('outgoing').length > 0 && <Text style={s.sec}>Gönderilen istekler</Text>}
              {by('outgoing').map((x) => <PersonRow key={x.uname} name={x.uname} line={lineOf(x)} right={<TouchableOpacity style={s.fpill} onPress={() => run('friend_remove', { p_username: x.uname })}><Text style={s.navText}>İptal</Text></TouchableOpacity>} />)}
              <Text style={s.sec}>Arkadaşlarım ({by('friend').length})</Text>
              {Array.isArray(R.list) && by('friend').length === 0 && <Text style={s.hint}>Henüz arkadaşın yok.</Text>}
              {by('friend').map((x) => <PersonRow key={x.uname} name={x.uname} line={lineOf(x)} right={<View style={{ flexDirection: 'row' }}><TouchableOpacity onPress={() => setCmp(x.uname)} style={{ padding: 8 }}><Ionicons name="git-compare-outline" size={20} color={C.accent} /></TouchableOpacity><TouchableOpacity onPress={() => remove(x.uname)} style={{ padding: 8 }}><Ionicons name="trash-outline" size={20} color={C.dim} /></TouchableOpacity></View>} />)}
            </>
          )}
        </ScrollView>
        {cmp && <CompareSheet me={me.username} other={cmp} onClose={() => setCmp(null)} />}
      </SafeAreaView>
    </Modal>
  );
}

function ClubsScreen({ me, onClose, openId }) {
  const [clubs, setClubs] = useState([]), [mine, setMine] = useState([]), [sel, setSel] = useState(null), [q, setQ] = useState(''), [mk, setMk] = useState(false), [nm, setNm] = useState(''), [ab, setAb] = useState(''), [jt, setJt] = useState('open'), [inv, setInv] = useState([]);
  const opened = useRef(false);
  const load = async () => {
    if (!online) return;
    try {
      let r = await api('clubs?select=id,name,about,vtype,owner,photo,join_type,preview&order=created_at.desc&limit=100');
      if (!r.ok) r = await api('clubs?select=id,name,about,vtype,owner,photo&order=created_at.desc&limit=100');
      if (!r.ok) r = await api('clubs?select=id,name,about,vtype,owner&order=created_at.desc&limit=100');
      const c = await r.json();
      setClubs(Array.isArray(c) ? c : []);
      if (openId && !opened.current && Array.isArray(c)) { const hit = c.find((x) => String(x.id) === String(openId)); if (hit) { opened.current = true; setSel(hit); } }
      const m = await (await api(`club_members?username=eq.${me.username}&select=club_id`)).json();
      setMine(Array.isArray(m) ? m.map((x) => x.club_id) : []);
      const iv = await (await api(`club_join?username=eq.${encodeURIComponent(me.username)}&kind=eq.invite&select=club_id`)).json();
      setInv(Array.isArray(iv) ? iv.map((x) => x.club_id) : []);
    } catch {}
  };
  useEffect(() => { load(); }, []);
  const answerInvite = async (id, ok) => { const r = await rpc('club_invite_respond', { p_club: id, p_accept: ok }); if (typeof r !== 'string') AlertX.alert('İşlem yapılamadı', 'İnternetini kontrol edip tekrar dene.'); load(); };
  const create = async () => {
    const n = nm.trim();
    if (n.length < 3) return AlertX.alert('Kulüp adı en az 3 karakter olmalı');
    try {
      const r = await api('clubs', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ name: n, about: ab.trim(), vtype: me.car?.vtype || 'car', owner: me.username, ...(jt !== 'open' ? { join_type: jt } : {}) }) });
      if (r.status === 409) return AlertX.alert('Bu kulüp adı alınmış');
      const [c] = await r.json();
      let m = await api('club_members', { method: 'POST', body: JSON.stringify({ club_id: c.id, username: me.username, role: 'owner' }) });
      if (!m.ok) await api('club_members', { method: 'POST', body: JSON.stringify({ club_id: c.id, username: me.username }) });
      setMk(false); setNm(''); setAb(''); setJt('open'); load(); setSel(c);
    } catch { AlertX.alert('Kulüp oluşturulamadı', 'Bağlantını ve sunucu ayarlarını kontrol et.'); }
  };
  const list = clubs.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal visible animationType="slide" onRequestClose={() => { if (sel) { setSel(null); load(); } else onClose(); }}>
      <SafeAreaView style={s.root}>
        {!online ? (
          <View style={{ padding: 20 }}><Text style={s.title}>Kulüpler</Text><Text style={s.itemSub}>Kulüpler için sunucu bağlantısı gerekli.</Text><TouchableOpacity onPress={onClose}><Text style={{ color: C.accent, padding: 16 }}>Kapat</Text></TouchableOpacity></View>
        ) : sel ? (
          <ClubView club={sel} me={me} onBack={() => { setSel(null); load(); }} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={s.title}>Kulüpler</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity></View>
            <TextInput style={[s.input, { marginTop: 0, marginBottom: 12 }]} value={q} onChangeText={setQ} placeholder="Kulüp ara" placeholderTextColor={C.dim} />
            <TouchableOpacity style={[s.btn, { marginTop: 0, marginBottom: 12 }]} onPress={() => setMk(!mk)}><Text style={s.btnText}>{mk ? 'Vazgeç' : 'Yeni kulüp kur'}</Text></TouchableOpacity>
            {mk && (
              <View style={[s.card, { marginBottom: 12, flexBasis: undefined }]}>
                <TextInput style={[s.input, { marginTop: 0 }]} value={nm} onChangeText={setNm} placeholder="Kulüp adı" placeholderTextColor={C.dim} maxLength={40} />
                <TextInput style={s.input} value={ab} onChangeText={setAb} placeholder="Kısa açıklama (marka, şehir, tarz...)" placeholderTextColor={C.dim} maxLength={140} />
                <Text style={[s.itemSub, { marginTop: 14 }]}>Katılım türü</Text>
                <Chips opts={JT_OPTS} val={jt} onPick={setJt} />
                <Text style={[s.itemSub, { marginTop: 8 }]}>{JT_INFO[jt]}</Text>
                <TouchableOpacity style={s.btn} onPress={create}><Text style={s.btnText}>Kur</Text></TouchableOpacity>
              </View>
            )}
            {clubs.some((c) => inv.includes(c.id)) && <Text style={[s.sec, { marginTop: 4 }]}>Davetler</Text>}
            {clubs.filter((c) => inv.includes(c.id)).map((c) => (
              <View key={'i' + c.id} style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
                <Av club={c} size={46} />
                <View style={{ flex: 1 }}><Text style={s.itemTitle}>{c.name}</Text><Text style={s.itemSub}>Seni davet etti</Text></View>
                <TouchableOpacity style={[s.fpill, { backgroundColor: C.accent }]} onPress={() => answerInvite(c.id, true)}><Text style={[s.navText, { color: '#06101F' }]}>Kabul</Text></TouchableOpacity>
                <TouchableOpacity style={s.fpill} onPress={() => answerInvite(c.id, false)}><Ionicons name="close" size={16} color={C.text} /></TouchableOpacity>
              </View>
            ))}
            {list.length === 0 && <Text style={s.hint}>Henüz kulüp yok. İlkini sen kur.</Text>}
            {list.map((c) => (
              <TouchableOpacity key={c.id} style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 12 }]} onPress={() => setSel(c)}>
                <Av club={c} size={46} />
                <View style={{ flex: 1 }}>
                  <Text style={s.itemTitle}>{c.name}{mine.includes(c.id) ? '  ✓' : ''}</Text>
                  <Text style={s.itemSub} numberOfLines={1}>{c.vtype === 'moto' ? 'Motor' : 'Araba'}{c.join_type === 'approval' ? ' · Onaylı' : c.join_type === 'invite' ? ' · Davetle' : ''}{c.about ? ' · ' + c.about : ''}</Text>
                </View>
                {c.join_type === 'invite' && <Ionicons name="lock-closed" size={20} color={C.dim} />}
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const SET_CATS = [
  ['account', 'person-circle-outline', 'Hesap', 'E-posta ve çıkış'],
  ['drive', 'speedometer-outline', 'Sürüş ve veriler', 'Rota kaydı saklama süresi'],
  ['privacy', 'lock-closed-outline', 'Gizlilik ve konum', 'Görünürlük ve hikaye kapsamı'],
  ['notif', 'notifications-outline', 'Bildirimler', 'Gazlama bildirimleri, arka plan izinleri'],
  ['server', 'server-outline', 'Sunucu', 'Bağlantı testi'],
  ['update', 'cloud-download-outline', 'Güncelleme', 'Sürüm ve güncelleme kontrolü'],
];
function SettingsModal({ prefs, setPrefs, onClose, autoCheck, username, email, onSignOut, onDeleteAccount }) {
  const [cat, setCat] = useState(autoCheck ? 'update' : null);
  const [st, setSt] = useState('idle');
  const [rel, setRel] = useState(null);
  const [sv, setSv] = useState('');
  const [pp, setPp] = useState(null);
  const [dlog, setDlog] = useState(null); // TEŞHİS
  useEffect(() => { if (cat === 'notif' && online) rpc('push_prefs_get').then((j) => setPp(Array.isArray(j) && j[0] ? j[0] : 'err')); }, [cat]);
  const setPref = (k, v) => { const n = { ...pp, [k]: v }; setPp(n); rpc('push_prefs_set', { p_friends: n.friends, p_clubs: n.clubs, p_events: n.events }); };
  const ping = async () => {
    if (!online) return setSv('Sunucu adresi ayarlı değil (config.js boş).');
    setSv('Deneniyor...');
    const res = await Promise.all(Object.entries({ profiles: 'username', clubs: 'id', club_members: 'club_id', club_posts: 'id', stories: 'id', presence: 'username' }).map(async ([n, c]) => { try { return [n, (await api(`${n}?select=${c}&limit=1`)).status]; } catch { return [n, 0]; } }));
    const bad = res.filter(([, c]) => c !== 200);
    setSv(bad.length ? 'Sorun var: ' + bad.map(([n, c]) => `${n} (${c || 'ulaşılamadı'})`).join(', ') + '. 404 = tablo yok, 401/403 = anahtar ya da izin, ulaşılamadı = adres yanlış.' : 'Sunucu hazır ✓ Tüm tablolara erişilebiliyor.');
  };
  const check = async () => {
    if (!GH_REPO) return setSt('norepo');
    setSt('checking');
    try {
      const j = await (await fetch(`https://api.github.com/repos/${GH_REPO}/releases/latest`)).json();
      const n = parseInt(String(j.tag_name).replace(/\D/g, ''), 10), apk = (j.assets || []).find((a) => a.name.endsWith('.apk'));
      if (n > BUILD && apk) { setRel({ n, url: apk.browser_download_url, page: j.html_url }); setSt('new'); } else setSt('latest');
    } catch { setSt('err'); }
  };
  const update = async () => {
    if (Platform.OS !== 'android') return Linking.openURL(rel.page);
    setSt('busy');
    try {
      const res = await FileSystem.downloadAsync(rel.url, FileSystem.cacheDirectory + 'apexdrive-update.apk');
      const uri = await FileSystem.getContentUriAsync(res.uri);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data: uri, flags: 1, type: 'application/vnd.android.package-archive' });
    } catch { Linking.openURL(rel.url); }
    setSt('new');
  };
  useEffect(() => { if (autoCheck) check(); }, []);
  const pkg = 'package:com.apexdrive.app';
  const openBattery = async () => { try { await IntentLauncher.startActivityAsync('android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', { data: pkg }); } catch { try { await IntentLauncher.startActivityAsync('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS'); } catch { Linking.openSettings(); } } };
  const openAuto = async () => { try { await IntentLauncher.startActivityAsync('miui.intent.action.OP_AUTO_START'); } catch { try { await IntentLauncher.startActivityAsync('android.settings.APPLICATION_DETAILS_SETTINGS', { data: pkg }); } catch { Linking.openSettings(); } } };
  const msg = { idle: '', checking: 'Kontrol ediliyor...', latest: 'En son sürümü kullanıyorsun.', err: 'Kontrol edilemedi. İnternetini kontrol et.', norepo: 'Güncelleme adresi tanımlı değil. Derleme dosyasını güncelleyip yeniden derlemen gerekiyor.', busy: 'İndiriliyor, kurulum ekranı açılacak...', new: rel ? `Yeni sürüm hazır (#${rel.n}).` : '' }[st];
  const Box = ({ title, sub, children }) => <View style={[s.card, { marginBottom: 12, flexBasis: undefined }]}><Text style={s.itemTitle}>{title}</Text>{!!sub && <Text style={[s.itemSub, { marginTop: 4 }]}>{sub}</Text>}{children}</View>;
  const back = () => (cat ? setCat(null) : onClose());
  const cats = online ? SET_CATS : SET_CATS.filter((c) => c[0] !== 'account');
  const pages = {
    account: (
      <>
        <Box title="E-posta" sub="Giriş e-postan başkalarına gösterilmez."><Text style={[s.itemTitle, { marginTop: 10 }]}>{email || '—'}</Text></Box>
        <Box title="Kullanıcı adı"><Text style={[s.itemTitle, { marginTop: 10 }]}>{username}</Text></Box>
        <TouchableOpacity style={[s.btn, { backgroundColor: '#FF453A22' }]} onPress={onSignOut}><Text style={[s.btnText, { color: '#FF6B6B' }]}>Çıkış yap</Text></TouchableOpacity>
        <TouchableOpacity style={[s.btn, { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#FF453A66', marginTop: 10 }]} onPress={onDeleteAccount}><Text style={[s.btnText, { color: '#FF6B6B' }]}>Hesabı sil</Text></TouchableOpacity>
      </>
    ),
    drive: (
      <>
      {!!ND && ( // TEŞHİS (geçici)
        <Box title="Algılama kaydı (geçici)" sub="Otomatik kayıt sorunu bulunana kadar duruyor. Kayıt kaçarsa bu ekranın görüntüsünü gönder.">
          {dlog != null && <Text selectable style={[s.itemSub, { marginTop: 10, color: C.text, fontSize: 12 }]}>{dlog || 'Kayıt yok'}</Text>}
          <TouchableOpacity style={s.btn} onPress={() => ND.getLog().then(setDlog).catch(() => setDlog('Okunamadı'))}><Text style={s.btnText}>Kaydı göster / yenile</Text></TouchableOpacity>
        </Box>
      )}
      <Box title="Sürüş yeniden izleme kaydı" sub="Seçilen günden eski sürüşlerin rota kaydı silinir, istatistiklerin ve bölgelerin kalır."><Chips opts={[7, 14, 21, 30].map((d) => [`${d} gün`, d])} val={prefs.keepDays} onPick={(v) => setPrefs({ ...prefs, keepDays: v })} /></Box>
      </>
    ),
    privacy: (
      <>
        <Box title="Yakındakilere görün" sub="Açıksan yakındaki sürücüler seni yaklaşık konumunla (≈100 m) hikaye haritasında görür."><Chips opts={[['Kapalı', false], ['Açık', true]]} val={prefs.visible} onPick={(v) => setPrefs({ ...prefs, visible: v })} /></Box>
        <Box title="Hikaye kapsamı" sub="Hikayeler sekmesinde hangi sürücüleri göreceğini seçer."><Chips opts={[['İlçe', 'ilce'], ['İl', 'il']]} val={prefs.scope || 'il'} onPick={(v) => setPrefs({ ...prefs, scope: v })} /></Box>
      </>
    ),
    notif: (
      <>
        {online && pp && pp !== 'err' && (
          <Box title="Anlık bildirimler" sub="Uygulama kapalıyken de telefonuna gelir. Kulüp mesajlarını tek tek kulüp ayarlarından sessize alabilirsin.">
            <Text style={[s.cLabel, { marginTop: 12 }]}>Arkadaşlık istekleri</Text>
            <Chips opts={[['Kapalı', false], ['Açık', true]]} val={pp.friends} onPick={(v) => setPref('friends', v)} />
            <Text style={[s.cLabel, { marginTop: 12 }]}>Kulüp mesajları</Text>
            <Chips opts={[['Kapalı', false], ['Açık', true]]} val={pp.clubs} onPick={(v) => setPref('clubs', v)} />
            <Text style={[s.cLabel, { marginTop: 12 }]}>Kulüp etkinlikleri</Text>
            <Chips opts={[['Kapalı', false], ['Açık', true]]} val={pp.events} onPick={(v) => setPref('events', v)} />
          </Box>
        )}
        <Box title="Gazlama bildirimleri" sub="Günde 3 kez, rastgele saatlerde (10:00–21:30 arası) sürüşe çıkmak ister misin diye sorar. O gün sürüş yaptıysan atlanır."><Chips opts={[['Kapalı', 0], ['Açık', 1]]} val={prefs.daily ? 1 : 0} onPick={(v) => setPrefs({ ...prefs, daily: v })} /></Box>
        {Platform.OS === 'android' && (
          <Box title="Arka planda bildirim" sub="Uygulama kapalıyken yeni sürüm bildiriminin gelmesi için telefonun uygulamayı arka planda çalıştırmasına izin vermesi gerekir. Xiaomi/POCO'da iki ayarı da aç.">
            <TouchableOpacity style={s.btn} onPress={openBattery}><Text style={s.btnText}>Pil kısıtlamasını kaldır</Text></TouchableOpacity>
            <TouchableOpacity style={[s.btn, { backgroundColor: C.line, marginTop: 10 }]} onPress={openAuto}><Text style={[s.btnText, { color: C.text }]}>Otomatik başlatma izni</Text></TouchableOpacity>
          </Box>
        )}
      </>
    ),
    server: (
      <Box title="Sunucu" sub="Sıralama, kulüpler ve hikayeler için.">
        {!!sv && <Text style={[s.itemSub, { marginTop: 10, color: C.text }]}>{sv}</Text>}
        <TouchableOpacity style={s.btn} onPress={ping}><Text style={s.btnText}>Bağlantıyı dene</Text></TouchableOpacity>
      </Box>
    ),
    update: (
      <Box title="Güncelleme" sub={`Kurulu sürüm: derleme #${BUILD}${RP.SHA ? ' · ' + RP.SHA : ''}`}>
        {!!msg && <Text style={[s.itemSub, { marginTop: 10, color: C.text }]}>{msg}</Text>}
        <TouchableOpacity style={s.btn} disabled={st === 'checking' || st === 'busy'} onPress={st === 'new' ? update : check}><Text style={s.btnText}>{st === 'new' ? 'Güncelle' : 'Güncellemeleri kontrol et'}</Text></TouchableOpacity>
        {Platform.OS === 'android' && <Text style={[s.hint, { textAlign: 'left' }]}>İlk güncellemede telefon "bu kaynaktan kuruluma izin ver" diye sorabilir.</Text>}
      </Box>
    ),
  };
  const cur = cats.find((c) => c[0] === cat);
  return (
    <Modal visible animationType="slide" onRequestClose={back}>
      <SafeAreaView style={s.root}>
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
              {!!cat && <TouchableOpacity onPress={back} style={{ padding: 6, marginRight: 4 }}><Ionicons name="chevron-back" size={28} color={C.accent} /></TouchableOpacity>}
              <Text style={[s.title, { marginBottom: 0, flexShrink: 1 }]} numberOfLines={1}>{cur ? cur[2] : 'Ayarlar'}</Text>
            </View>
            <TouchableOpacity onPress={onClose} style={{ padding: 6 }}><Ionicons name="close" size={28} color={C.text} /></TouchableOpacity>
          </View>
          {!cat && cats.map(([k, ic, ti, sub]) => (
            <TouchableOpacity key={k} style={[s.item, { flexDirection: 'row', alignItems: 'center', gap: 14 }]} onPress={() => setCat(k)}>
              <Ionicons name={ic} size={26} color={C.accent} />
              <View style={{ flex: 1 }}><Text style={s.itemTitle}>{ti}</Text><Text style={s.itemSub}>{sub}</Text></View>
              <Ionicons name="chevron-forward" size={20} color={C.dim} />
            </TouchableOpacity>
          ))}
          {!!cat && !!cur && pages[cat]}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// ---- Kendi uyarı penceremiz (telefonun varsayılan uyarısı yerine) ----
const Dlg = { show: null };
const ME = { car: '', user: '' };
const AlertX = { alert: (title, msg, buttons) => { if (Dlg.show) Dlg.show({ title, msg, buttons }); } };
const backStack = [];
function useBack(active, fn) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    if (!active) return;
    const h = () => ref.current();
    backStack.push(h);
    return () => { const i = backStack.indexOf(h); if (i >= 0) backStack.splice(i, 1); };
  }, [active]);
}
function DialogHost({ dlg, onClose }) {
  const last = useRef(null);
  if (dlg) last.current = dlg;
  const d = dlg || last.current || {}, btns = d.buttons && d.buttons.length ? d.buttons : [{ text: 'Tamam' }];
  const kind = (b, i) => (b.style === 'destructive' ? 'd' : b.style === 'cancel' || (!b.style && i < btns.length - 1) ? 'c' : 'p');
  const BG = { d: '#FF453A22', c: C.line, p: C.accent }, FG = { d: '#FF6B6B', c: C.text, p: '#06101F' };
  return (
    <Modal visible={!!dlg} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.dlgBg}>
        <View style={s.dlg}>
          <Text style={s.dlgT}>{d.title}</Text>
          {!!d.msg && <Text style={s.dlgM}>{d.msg}</Text>}
          <View style={{ flexDirection: btns.length > 2 ? 'column' : 'row', gap: 10, marginTop: 20 }}>
            {btns.map((b, i) => {
              const k = kind(b, i);
              return (
                <TouchableOpacity key={i} style={[s.dlgB, { backgroundColor: BG[k] }, btns.length > 2 && { flex: 0, minHeight: 46 }]} onPress={() => { onClose(); b.onPress && b.onPress(); }}>
                  <Text style={[s.dlgBT, { color: FG[k] }]}>{b.text}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---- Fotoğraf galerisi: sağa sola kaydır, iki parmak ya da çift dokunmayla yakınlaştır, geri tuşu ya da X ile kapat ----
// items: [{ key, uri }] ya da [{ key, id }] (id: kulüp mesajı, görsel gerektikçe yüklenir)
function GalleryPage({ item, w, h, onZoom, active }) {
  const [u, setU] = useState(item.uri || mcache.get(item.id) || null);
  useEffect(() => { if (!u && item.id) loadMedia(item.id).then(setU).catch(() => {}); }, []);
  if (item.video) return <View style={{ width: w, height: h, justifyContent: 'center', alignItems: 'center' }}><Video source={{ uri: item.uri }} style={{ width: w, height: h * 0.8 }} useNativeControls resizeMode={ResizeMode.CONTAIN} shouldPlay={active} /></View>;
  return <View style={{ width: w, height: h, justifyContent: 'center', alignItems: 'center' }}>{u ? <ZoomImage uri={u} w={w} h={h * 0.8} onZoom={onZoom} /> : <ActivityIndicator color="#fff" />}</View>;
}
function Gallery({ items, start, onClose, onDelete }) {
  const { width: W, height: H } = Dimensions.get('window');
  const [i, setI] = useState(Math.min(start, Math.max(0, items.length - 1))), [zoom, setZoom] = useState(false);
  useEffect(() => { if (items.length === 0) onClose(); }, [items.length]);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <FlatList data={items} horizontal pagingEnabled scrollEnabled={!zoom} showsHorizontalScrollIndicator={false} initialScrollIndex={Math.min(start, Math.max(0, items.length - 1))} keyExtractor={(x) => String(x.key)}
          getItemLayout={(_, k) => ({ length: W, offset: W * k, index: k })} windowSize={3} initialNumToRender={1} maxToRenderPerBatch={1} removeClippedSubviews
          onMomentumScrollEnd={(e) => setI(Math.round(e.nativeEvent.contentOffset.x / W))}
          renderItem={({ item, index }) => <GalleryPage item={item} w={W} h={H} onZoom={setZoom} active={index === i} />} />
        <View style={s.pvTop}>
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>{Math.min(i, items.length - 1) + 1} / {items.length}</Text>
          <View style={{ flexDirection: 'row', gap: 22 }}>
            {onDelete && <TouchableOpacity onPress={() => items[i] && onDelete(items[i].key)}><Ionicons name="trash-outline" size={26} color="#fff" /></TouchableOpacity>}
            <TouchableOpacity onPress={onClose}><Ionicons name="close" size={30} color="#fff" /></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---- Yol projeksiyonu paylaşım şablonları ----
const GCOL = ['#FFB02E', '#6EC7C7', '#FF453A', '#BF5AF2', '#34C759', '#FFFFFF'];
const spBar = (route, n = 36) => Array.from({ length: n }, (_, j) => spColor(route[Math.min(route.length - 1, Math.floor((j / n) * route.length))]?.v));
function flatRoute(route, w, h) {
  const k = Math.cos(route[0].latitude * Math.PI / 180), step = Math.ceil(route.length / 200);
  const pts = route.filter((_, i) => i % step === 0 || i === route.length - 1);
  const xs = pts.map((p) => p.longitude * k), ys = pts.map((p) => -p.latitude), n = pts.length - 1;
  // rota, başlangıç altta bitiş yukarıda olacak şekilde döndürülür
  const a = Math.atan2(xs[n] - xs[0], -(ys[n] - ys[0])), ca = Math.cos(a), sa = Math.sin(a);
  const R = pts.map((_, i) => [xs[i] * ca + ys[i] * sa, -xs[i] * sa + ys[i] * ca]);
  const x0 = Math.min(...R.map((p) => p[0])), y0 = Math.min(...R.map((p) => p[1]));
  const dx = Math.max(...R.map((p) => p[0])) - x0 || 1e-9, dy = Math.max(...R.map((p) => p[1])) - y0 || 1e-9;
  const sc = Math.min((w - 30) / dx, (h - 30) / dy), ox = (w - dx * sc) / 2, oy = (h - dy * sc) / 2;
  return R.map((p) => [ox + (p[0] - x0) * sc, oy + (p[1] - y0) * sc]);
}
function SceneBg({ w, h, v }) {
  const c = [['#FF9A3C', '#5B2A6E'], ['#27507A', '#0B1020']][v] || ['#FF9A3C', '#5B2A6E'];
  return (
    <Svg width={w} height={h} style={StyleSheet.absoluteFill}>
      <Defs><LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor={c[1]} /><Stop offset="0.4" stopColor={c[0]} /><Stop offset="0.41" stopColor="#17171C" /><Stop offset="1" stopColor="#09090C" /></LinearGradient></Defs>
      <Rect width={w} height={h} fill="url(#sky)" />
      <Path d={`M0 ${h * 0.41} L${w * 0.18} ${h * 0.31} L${w * 0.4} ${h * 0.39} L${w * 0.62} ${h * 0.28} L${w * 0.84} ${h * 0.38} L${w} ${h * 0.33} L${w} ${h * 0.41} Z`} fill="#0E0E16" />
    </Svg>
  );
}
function RoadCard({ t, W, H, tpl, photo, scene, gc, dim, names, persp }) {
  const GW = 340, GH = 374, RW = GW * 0.86, RH = GH * 0.4, k = Math.min((W * 0.94) / GW, (H * 0.93) / GH);
  const end = new Date(t.start + t.duration * 1000);
  const hm = end.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const arrive = `${hm}, ${end.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const km = t.dist < 10 ? t.dist.toFixed(1) : Math.round(t.dist), sp = Math.round(t.max), avg = Math.round(Math.min(t.avg, t.max));
  const P = t.route && t.route.length > 1 ? flatRoute(t.route, RW, RH) : null;
  const d = P ? P.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ') : '';
  const at = (f) => P[Math.round(f * (P.length - 1))];
  const gold = { color: gc, fontStyle: 'italic' }, soft = { color: gc + 'DD', fontStyle: 'italic' };
  const cm = { fill: 'none', strokeLinejoin: 'round', strokeLinecap: 'round' };
  const p0 = P && P[0];
  return (
    <>
      {photo ? <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} resizeMode="cover" /> : <SceneBg w={W} h={H} v={scene} />}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(0,0,0,${[0, 0.25, 0.5][dim]})` }]} />
      <View style={{ position: 'absolute', left: (W - GW) / 2, top: H - 4 - (GH * k) / 2 - GH / 2, width: GW, height: GH, transform: persp ? [{ perspective: 800 }, { rotateX: '38deg' }, { scale: k }] : [{ scale: k }] }}>
        {P && (
          <View style={{ position: 'absolute', left: (GW - RW) / 2, top: 0, width: RW, height: RH }}>
            <Svg width={RW} height={RH}>
              <Path d={d} stroke={gc} strokeWidth={20} opacity={0.14} {...cm} />
              <Path d={d} stroke={gc} strokeWidth={12} opacity={0.3} {...cm} />
              <Path d={d} stroke={gc} strokeWidth={6} {...cm} />
              <Path d={d} stroke="#FFF3D6" strokeWidth={2} {...cm} />
              {tpl === 0
                ? <Polygon points={`${p0[0]},${p0[1] - 16} ${p0[0] + 12},${p0[1] + 10} ${p0[0]},${p0[1] + 4} ${p0[0] - 12},${p0[1] + 10}`} fill="#0008" stroke="#fff" strokeWidth={2} />
                : <Circle cx={p0[0]} cy={p0[1]} r={9} fill="#0008" stroke="#fff" strokeWidth={2} />}
            </Svg>
            {[0.3, 0.55, 0.8, 1].map((f, j) => (names[j + 1] ? <Text key={j} style={[s.rcLbl, soft, { left: at(f)[0] + 8, top: at(f)[1] - 8 }]}>{names[j + 1]}</Text> : null))}
            {names[0] ? <Text style={[s.rcLbl, soft, { left: Math.max(0, p0[0] - 36), top: p0[1] + 14 }]}>{names[0]}</Text> : null}
          </View>
        )}
        {tpl === 0 ? (
          <View style={{ position: 'absolute', left: 0, top: GH * 0.44, width: GW }}>
            <View style={[s.rcBox, { borderColor: gc + 'AA', alignSelf: 'flex-start', minWidth: GW * 0.5 }]}>
              <Text style={[s.rcBig, gold]}>{fmtDur(t.duration)}</Text>
              <Text style={[s.rcMid, soft]}>{km} km</Text>
              <Text style={[s.rcSm, soft]}>Maks. hız {sp} km/s</Text>
            </View>
            <View style={[s.rcSign, { marginTop: 10 }]}><Text style={s.rcSignT}>{sp}</Text></View>
            <Text style={[s.rcMid, soft, { marginTop: 8 }]}>Varış · {arrive}</Text>
            {P && <View style={s.rcBar}>{spBar(t.route).map((c, j) => <View key={j} style={{ flex: 1, backgroundColor: c }} />)}</View>}
            <Text style={[s.rcMid, soft, { marginTop: 8 }]}>{fmtDur(t.duration)} · {km} km</Text>
          </View>
        ) : (
          <View style={{ position: 'absolute', left: 0, top: GH * 0.43, width: GW }}>
            <View style={[s.rcBox, { borderColor: gc + '88', alignSelf: 'flex-start' }]}>
              <Text style={[s.rcMid, gold]}>{fmtDur(t.duration)}</Text>
              <Text style={[s.rcSm, soft]}>Maks. hız {sp} km/s</Text>
            </View>
            <View style={[s.rcPanel, { borderColor: gc + '88', marginTop: 14 }]}>
              {[[`${km} km`, 'Mesafe'], [fmtDur(t.duration), 'Süre'], [hm, 'Varış']].map(([v, l], j) => (
                <View key={j} style={{ flex: 1, alignItems: 'center' }}><Text style={[s.rcBig2, gold]}>{v}</Text><Text style={[s.rcSm, soft]}>{l}</Text></View>
              ))}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>
              <View style={[s.rcGauge, { borderColor: gc + 'AA' }]}><Text style={[s.rcBig2, gold]}>{avg}</Text><Text style={[s.rcSm, soft]}>km/s</Text></View>
              <View style={[s.rcPill, { flex: 1 }]}><Text style={[s.rcMid, soft]} numberOfLines={1}>{ME.car || 'Ortalama hız'}</Text></View>
              <View style={[s.rcTile, { borderColor: gc }]}><Text style={[s.rcMid, gold]}>ApexDrive</Text></View>
            </View>
          </View>
        )}
      </View>
    </>
  );
}

// ---- Araç belgeleri: başlangıç tarihi + süre -> bitiş otomatik ----
const DEFY = { sigorta: 1, kasko: 1, vize: 2 };
const addYears = (d, n) => { const x = new Date(d); x.setFullYear(x.getFullYear() + n); return x; };
const fmtOut = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;

function FuelCalc({ t, rates }) {
  if (!rates) return <Text style={[s.hint, { textAlign: 'left' }]}>Yakıt hesabı için Garajım → Yakıt / Şarj'a bir yakıt kaydı ekle ya da litre fiyatını gir.</Text>;
  const liters = (t.dist * rates.cons) / 100, perKm = (rates.cons / 100) * rates.price;
  return (
    <View>
      <Text style={s.sec}>Yakıt hesabı</Text>
      <Grid>
        <Card icon="water" color={C.accent} label="Tahmini yakıt" value={liters.toFixed(1)} unit="L" />
        <Card icon="cash" color="#34C759" label="Yolun masrafı" value={fmtMoney(liters * rates.price)} />
        <Card wide icon="navigate" color="#BF5AF2" label="Km maliyeti" value={perKm.toFixed(2)} unit="₺/km" />
      </Grid>
      <Text style={[s.hint, { textAlign: 'left' }]}>{`Ortalama tüketim (${rates.cons.toFixed(1)} L/100 km) ve son yakıt fiyatına (${rates.price.toFixed(2)} ₺/L) göre tahmindir.`}</Text>
    </View>
  );
}
function Detail({ t, rates, onBack, onDelete, onUpdate, onTransfer }) {
  const [sharing, setSharing] = useState(false), [sn, setSn] = useState(false), [note, setNote] = useState(t.note || ''), nref = useRef(note);
  nref.current = note;
  const saveNote = () => { const v = nref.current.trim(); if (v !== (t.note || '')) onUpdate(t.id, { note: v }); };
  useEffect(() => () => saveNote(), []);
  const snap = async () => {
    if (t.snapped && t.raw) return onUpdate(t.id, { route: t.raw, snapped: false, raw: null });
    setSn(true);
    const r = await snapRoute(t.route);
    setSn(false);
    if (!r) return AlertX.alert('Yola oturtulamadı', 'İnternet yok ya da bu yol haritada kayıtlı değil (ör. toprak yol). Rota olduğu gibi kaldı.');
    onUpdate(t.id, { route: r, snapped: true, raw: t.route.filter((_, i) => i % Math.ceil(t.route.length / 400) === 0) });
  };
  return (
    <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
      <TouchableOpacity onPress={onBack}><Text style={{ color: C.accent, marginBottom: 12 }}>Geri</Text></TouchableOpacity>
      <Text style={s.h1}>{fmtDate(t.start)}</Text>
      <View style={{ marginTop: -8, marginBottom: 12 }}><Chips opts={TRIP_TAGS.map((g) => [g, g])} val={t.tag || null} onPick={(g) => onUpdate(t.id, { tag: t.tag === g ? null : g })} /></View>
      {t.route?.length > 1 ? <ReplayBox t={t} /> : <Text style={[s.hint, { marginBottom: 12 }]}>Bu sürüşün rota kaydı, saklama süresi dolduğu için silindi.</Text>}
      {t.route?.length > 4 && <TouchableOpacity style={[s.btn, { backgroundColor: C.card, marginTop: 0, marginBottom: 12 }]} onPress={snap} disabled={sn}><Text style={[s.btnText, { color: C.accent }]}>{sn ? 'Yola oturtuluyor...' : t.snapped ? 'Ham rotaya dön' : 'Rotayı yola oturt'}</Text></TouchableOpacity>}
      <SpeedDist route={t.route} />
      <TripStats t={t} />
      <FuelCalc t={t} rates={rates} />
      <View style={[s.card, { flexBasis: undefined, marginTop: 12 }]}>
        <Text style={s.itemSub}>Not</Text>
        <TextInput style={[s.input, { marginTop: 8, minHeight: 80, textAlignVertical: 'top' }]} value={note} onChangeText={setNote} onBlur={saveNote} placeholder="Not ekle" placeholderTextColor={C.dim} maxLength={300} multiline />
      </View>
      <TouchableOpacity style={s.btn} onPress={() => setSharing(true)}><Text style={s.btnText}>Sürüşü paylaş</Text></TouchableOpacity>
      {t.route?.length > 1 && <TouchableOpacity style={[s.btn, { backgroundColor: C.card, marginTop: 10 }]} onPress={() => exportGpx(t)}><Text style={[s.btnText, { color: C.accent }]}>GPX olarak dışa aktar</Text></TouchableOpacity>}
      {onTransfer && <TouchableOpacity style={[s.btn, { backgroundColor: C.card, marginTop: 10 }]} onPress={onTransfer}><Text style={[s.btnText, { color: C.accent }]}>Başka araca aktar</Text></TouchableOpacity>}
      <TouchableOpacity style={[s.btn, { backgroundColor: C.card, marginTop: 10 }]} onPress={onDelete}>
        <Text style={[s.btnText, { color: '#FF6B6B' }]}>Sürüşü sil</Text>
      </TouchableOpacity>
      {sharing && <ShareSheet t={t} onClose={() => setSharing(false)} />}
    </ScrollView>
  );
}

function VehicleAsk({ info, vehicles, title, sub, btn, onPick, onClose }) {
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '85%' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}><Text style={s.sec}>{title || 'Sürüş kaydedildi'}</Text><TouchableOpacity onPress={onClose}><Ionicons name="close" size={26} color={C.text} /></TouchableOpacity></View>
          <Text style={s.itemSub}>{sub || `${info.n > 1 ? `${info.n} sürüş` : 'Sürüş'} otomatik kaydedildi. Hangi araçla sürdün?`}</Text>
          <ScrollView>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
              {vehicles.map((v) => (
                <TouchableOpacity key={v.id} style={[s.gCard, { width: '48%' }, v.id === info.cur && { borderColor: C.accent }]} onPress={() => onPick(v.id)}>
                  <VIcon v={v} />
                  <Text style={s.itemTitle} numberOfLines={1}>{v.brand} {carName(v)}</Text>
                  <Text style={s.itemSub}>{v.year}{v.id === info.cur ? ' · kayıtlı' : ''}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </ScrollView>
          <TouchableOpacity style={s.btn} onPress={onClose}><Text style={s.btnText}>{btn || 'Doğru'}</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
const NEWS_VERSION = 16;
const NEWS = [
  { v: 16, kind: 'nearby', title: 'Profil fotoğrafın haritada', text: 'Hikayeler sekmesinde artık harf yerine sürücülerin profil fotoğrafları görünür. Konum yaklaşık 100 m hassasiyetle ve GPS ile alınır. İlçe / İl seçimi Ayarlar\'a taşındı (Hikaye kapsamı).' },
  { v: 16, kind: 'garage', title: 'Aracını düzenle', text: 'Araç sekmesinde seçili aracın yanındaki Düzenle düğmesiyle marka, model, yıl ve araç türünü düzeltebilirsin. Km ve dönüş verilerin yerinde kalır.' },
  { v: 15, kind: 'launch', title: 'Launch Control', text: 'Menüden aç, araç dururken Başlat\'a bas. 5\'ten geri sayar, gaza basınca 0–100, 100–200, 0–200 ve çeyrek mil sürelerini ölçer. Rekorların Profil\'de saklanır. Sadece kapalı pist ya da özel alanda dene.' },
  { v: 15, kind: 'music', title: 'Hikayede müzik düzenleyici', text: 'Şarkıyı seç; albüm, plak ya da etiket stilini belirle ve dalga çubuğunu kaydırarak şarkının istediğin yerinden 5, 10 ya da 15 saniye seç. "Tam şarkı" kaynağında şarkının tamamından seçebilirsin.' },
  { v: 15, kind: 'stories', title: 'Hikayelerim: Güncel ve Arşiv', text: 'Hikayeni tek ekrandan paylaş. 24 saati dolan hikayelerin Arşiv\'de 30 gün saklanır; kimlerin baktığını gör, indir ya da sil.' },
  { v: 15, kind: 'nearby', title: 'Yakındaki sürücüler', text: 'Hikayeler sekmesinde aynı ilçe ya da ildeki sürücüleri ve hikayelerini gör. Hikayenin paylaşıldığı yer artık hikayenin üstünde yazar.' },
  { v: 15, kind: 'map', title: 'Harita sadeleşti', text: 'Rota sekmesi kalktı. Sürüş sırasında rotan Bölgelerim haritasında canlı olarak görünür.' },
  { v: 15, kind: 'back', title: 'Geri tuşu', text: 'Menülerden geri çıkar. Ana ekranda iki kez bas, uygulamadan çık.' },
  { v: 15, kind: 'bell', title: 'Arka planda bildirim', text: 'Yeni sürüm bildirimi kapalıyken de gelsin diye Ayarlar\'daki pil ve otomatik başlatma izinlerini aç.' },
];
const hexPts = (cx, cy, r) => [0, 1, 2, 3, 4, 5].map((i) => { const a = ((60 * i - 30) * Math.PI) / 180; return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`; }).join(' ');
function NewsArt({ kind }) {
  const box = { height: 210, borderRadius: 28, backgroundColor: C.card, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginBottom: 22 };
  if (kind === 'launch') return (<View style={box}><Ionicons name="flag" size={26} color={C.warn} /><Text style={{ color: C.accent, fontSize: 64, fontWeight: '800' }}>6.84</Text><Text style={s.itemSub}>0–100 km/s · saniye</Text><View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>{[5, 4, 3, 2, 1].map((n) => <View key={n} style={s.newsDot}><Text style={{ color: C.text, fontWeight: '800' }}>{n}</Text></View>)}</View></View>);
  if (kind === 'music') { const bars = waveBars('news', 34); return (<View style={box}><Ionicons name="disc" size={56} color={C.accent} /><View style={{ flexDirection: 'row', alignItems: 'center', height: 54, gap: 3, marginTop: 12 }}>{bars.map((b, i) => <View key={i} style={{ width: 6, height: 8 + b * 34, borderRadius: 3, backgroundColor: i >= 10 && i < 24 ? C.text : C.dim }} />)}</View><View style={{ position: 'absolute', bottom: 38, width: 14 * 6 + 8, height: 62, borderRadius: 12, borderWidth: 3, borderColor: '#FFB02E' }} /><Text style={[s.itemSub, { marginTop: 10 }]}>Çalacak kısmı kaydırarak seç</Text></View>); }
  if (kind === 'stories') return (<View style={box}><View style={{ flexDirection: 'row', gap: 14 }}>{['A', 'K', 'M'].map((l, i) => <View key={l} style={[s.nbAv, { width: 66, height: 66, borderRadius: 33, borderColor: i === 1 ? C.dim : '#FF2D55' }]}><Text style={s.pLetter}>{l}</Text></View>)}</View><View style={{ flexDirection: 'row', gap: 8, marginTop: 18 }}><View style={[s.fpill, { backgroundColor: C.sel }]}><Text style={s.navText}>Güncel</Text></View><View style={s.fpill}><Text style={s.navText}>Arşiv</Text></View></View></View>);
  if (kind === 'nearby') return (<View style={box}><Ionicons name="location" size={46} color="#FF2D55" /><View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>{['E', 'S', 'B', 'D'].map((l, i) => <View key={l} style={[s.nbAv, { borderColor: i % 2 ? C.accent : '#FF2D55' }]}><Text style={s.pLetter}>{l}</Text></View>)}</View><View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}><View style={s.fpill}><Text style={s.navText}>İlçe</Text></View><View style={[s.fpill, { backgroundColor: C.sel }]}><Text style={s.navText}>İl</Text></View></View></View>);
  if (kind === 'garage') return (<View style={box}><View style={[s.gCard, { borderColor: C.accent, width: 190 }]}><Ionicons name="car-sport" size={30} color={C.accent} /><Text style={s.itemTitle}>Renault Megane</Text><Text style={s.itemSub}>2007 · seçili</Text></View><View style={[s.fpill, { marginTop: 16 }]}><Ionicons name="create-outline" size={16} color={C.text} /><Text style={s.navText}>Düzenle</Text></View></View>);
  if (kind === 'map') return (<View style={box}><Svg width={240} height={190}>{[[120, 95, 1], [120 + 58.9, 95, 1], [120 - 58.9, 95, 0], [150, 146, 1], [90, 146, 0], [150, 44, 0], [90, 44, 0]].map(([x, y, f], i) => <Polygon key={i} points={hexPts(x, y, 33)} fill={f ? '#2F8F9380' : 'none'} stroke="#7DD3D8" strokeWidth={1.5} />)}</Svg></View>);
  if (kind === 'back') return (<View style={box}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Ionicons name="chevron-back" size={70} color={C.accent} /><Text style={{ color: C.text, fontSize: 56, fontWeight: '800' }}>2×</Text></View><Text style={s.itemSub}>Ana ekranda çıkmak için</Text></View>);
  return (<View style={box}><View style={{ width: 150, height: 150, borderRadius: 75, borderWidth: 2, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }}><View style={{ width: 100, height: 100, borderRadius: 50, borderWidth: 2, borderColor: C.dim, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="notifications" size={44} color={C.accent} /></View></View></View>);
}
function NewsSheet({ items, onClose }) {
  const W = Dimensions.get('window').width, [i, setI] = useState(0), ref = useRef(null);
  const last = i === items.length - 1;
  const go = (k) => { try { ref.current && ref.current.scrollToIndex({ index: k, animated: true }); } catch {} setI(k); };
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView style={s.root}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 8 }}>
          <Text style={s.name}>Yenilikler</Text>
          <TouchableOpacity onPress={onClose}><Text style={{ color: C.dim, fontSize: 16 }}>Atla</Text></TouchableOpacity>
        </View>
        <FlatList ref={ref} data={items} horizontal pagingEnabled showsHorizontalScrollIndicator={false} keyExtractor={(x) => x.title} getItemLayout={(_, k) => ({ length: W, offset: W * k, index: k })} onMomentumScrollEnd={(e) => setI(Math.round(e.nativeEvent.contentOffset.x / W))}
          renderItem={({ item }) => (<View style={{ width: W, padding: 24 }}><NewsArt kind={item.kind} /><Text style={[s.name, { marginBottom: 10 }]}>{item.title}</Text><Text style={s.newsT}>{item.text}</Text></View>)} />
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 12 }}>{items.map((x, k) => <View key={x.title} style={{ width: k === i ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: k === i ? C.accent : C.line }} />)}</View>
        <TouchableOpacity style={[s.btn, { marginHorizontal: 24, marginTop: 0, marginBottom: 18 }]} onPress={() => (last ? onClose() : go(i + 1))}><Text style={s.btnText}>{last ? 'Başla' : 'İleri'}</Text></TouchableOpacity>
      </SafeAreaView>
    </Modal>
  );
}
function AppInner({ ready }) {
  const sysScheme = useColorScheme();
  const [acct, setAcct] = useState('loading'), [link, setLink] = useState('wait'), [got, setGot] = useState({}), [pushClub, setPushClub] = useState(null);
  useEffect(() => {
    if (!online) { setAcct('in'); setLink('ok'); return; }
    restore().then((u) => setAcct(u ? 'in' : 'out')).catch(() => setAcct('out'));
  }, []);
  const [prefs, setPrefs] = useState({ theme: 'system', keepDays: 14, visible: false, daily: 1, scope: 'il', auto: false });
  const eff = prefs.theme === 'system' ? (sysScheme === 'light' ? 'light' : 'dark') : prefs.theme;
  if (curTheme !== eff + (prefs.accent || '')) { curTheme = eff + (prefs.accent || ''); const B = eff === 'light' ? LIGHT : DARK; C = prefs.accent ? { ...B, accent: prefs.accent, sel: mixHex(B.card, prefs.accent, 0.2) } : B; s = mk(); }
  const [menu, setMenu] = useState(false), [screen, setScreen] = useState(null), [cellStore, setCellStore] = useState([]);
  const pLoaded = useRef(false), tripsReady = useRef(false), importing = useRef(false), uiReady = useRef(false), autoGen = useRef(0), ar = useRef({ id: '', n: 0 }), askRef = useRef({}), tripsRef = useRef([]), undoT = useRef(0);
  const [pReady, setPReady] = useState(false);
  const [dlg, setDlg] = useState(null);
  Dlg.show = setDlg;
  const [settingsOpen, setSettingsOpen] = useState(false), [autoUpd, setAutoUpd] = useState(false);
  const [news, setNews] = useState(null), [launches, setLaunches] = useState([]), [toast, setToast] = useState(''), lastBack = useRef(0), tabRef = useRef('drive');
  const [tab, setTab] = useState('drive');
  const [profile, setProfile] = useState(undefined);
  const [social, setSocial] = useState({ friends: [], incoming: 0 });
  const [shareTrip, setShareTrip] = useState(null), [detailOpen, setDetailOpen] = useState(false), [profEdit, setProfEdit] = useState(false), [parkOff, setParkOff] = useState([]), [parkMan, setParkMan] = useState({}), [tagAsk, setTagAsk] = useState(null), [moved, setMoved] = useState(0), [undo, setUndo] = useState(null), [askVeh, setAskVeh] = useState(null), [careAll, setCareAll] = useState(null), [careOpen, setCareOpen] = useState(null);
  const [docsBy, setDocsBy] = useState({});
  const [rem, setRem] = useState({ start: 30, freq: 1, hour: 9 });
  const vLoaded = useRef(false), vidRef = useRef('v0');
  const vehicles = (profile && profile.vehicles) || [];
  const [trips, setTrips] = useState([]);
  const [regions, setRegions] = useState({});
  const [cur, setCur] = useState(null);
  const [ask, setAsk] = useState(null), [addMedia, setAddMedia] = useState(null);
  const [on, setOn] = useState(false);
  const [live, setLive] = useState({ speed: 0, dist: 0, max: 0, g: 0, secs: 0 });
  const [route, setRoute] = useState([]);
  const regionsRef = useRef({}), lastGeo = useRef(null), onRef = useRef(false), pending = useRef(null), checkRef = useRef(() => {});

  useEffect(() => {
    loadTrips().then(({ list, blocked }) => {
      setTrips(list); const rd = resumeDrive(list);
      if (!blocked) rd.finally(() => { tripsReady.current = true; importAuto(); });
      if (blocked) AlertX.alert('Sürüş kayıtları okunamadı', 'Kayıtların korunması için yeni sürüşler bu oturumda kaydedilmeyecek. Lütfen uygulamayı yeniden başlat; sorun sürerse bize bildir.');
    });
    AsyncStorage.getItem(PKEY).then((v) => setProfile(v ? initGarage(JSON.parse(v)) : null)).catch(() => setProfile(null));
    AsyncStorage.getItem(RKEY).then((v) => { if (v) { regionsRef.current = JSON.parse(v); setRegions(regionsRef.current); } }).catch(() => {});
    Location.requestForegroundPermissionsAsync().catch(() => {});
    onTick = () => {
      setLive({ speed: R.last.v * 3.6, dist: R.dist, max: R.max, g: R.maxG, secs: (Date.now() - R.t0) / 1000 });
      setRoute(R.route.slice());
      checkRef.current(R.last.c.latitude, R.last.c.longitude);
    };
    return () => { onTick = null; };
  }, []);

  const saveRegions = (n) => { regionsRef.current = n; setRegions(n); AsyncStorage.setItem(RKEY, JSON.stringify(n)).catch(() => {}); };

  // Yeni genel bölgeye girince bir kez sorar; sürüş sırasında dikkat dağıtmamak için sürüş bitince gösterir.
  checkRef.current = async (lat, lon) => {
    const p = { latitude: lat, longitude: lon };
    if (lastGeo.current && hav(lastGeo.current, p) < 3) return;
    lastGeo.current = p;
    try {
      const [a] = await Location.reverseGeocodeAsync(p);
      const name = a && (a.subregion || a.city || a.region);
      if (!name) return;
      const key = [a.isoCountryCode, a.region, name].join('|');
      const known = regionsRef.current[key];
      setCur({ key, name, photo: known?.photo });
      if (!known?.seen) {
        saveRegions({ ...regionsRef.current, [key]: { ...known, name, seen: true, at: Date.now() } });
        if (onRef.current) pending.current = [...(pending.current || []), { key, name }]; else setAsk({ list: [{ key, name }] });
      }
    } catch {}
  };

  const pickMedia = async (key, nm) => {
    setAsk(null);
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.7, allowsMultipleSelection: true, selectionLimit: 10 });
      if (res.canceled) return;
      const ph = [], vd = [];
      for (const a of res.assets) {
        const vid = a.type === 'video', m = /\.([a-z0-9]{2,4})(\?|$)/i.exec(String(a.uri)), ext = vid ? (m ? m[1].toLowerCase() : 'mp4') : 'jpg';
        const to = FileSystem.documentDirectory + `reg_${Date.now()}_${ph.length + vd.length}.${ext}`;
        await FileSystem.copyAsync({ from: a.uri, to });
        (vid ? vd : ph).push(to);
      }
      const old = regionsRef.current[key] || {}, photos = [...(old.photos || (old.photo ? [old.photo] : [])), ...ph];
      saveRegions({ ...regionsRef.current, [key]: { ...old, photos, photo: photos[0], videos: [...(old.videos || []), ...vd], name: old.name || nm || key.split('|')[2] || '', seen: true } });
      if (ph.length) setCur((c) => (c && c.key === key ? { ...c, photo: photos[0] } : c));
    } catch { AlertX.alert('Eklenemedi', 'Galeri iznini kontrol et. Video çok büyükse yeterli yer olmayabilir.'); }
  };
  const delMedia = (key, uri) => {
    const old = regionsRef.current[key] || {}, photos = (old.photos || []).filter((p) => p !== uri), videos = (old.videos || []).filter((v) => v !== uri);
    saveRegions({ ...regionsRef.current, [key]: { ...old, photos, videos, photo: photos[0] } });
    setCur((c) => (c && c.key === key ? { ...c, photo: photos[0] } : c));
    FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  };

  // Sürüşü kaydeder (normal bitiş ya da yarıda kalan sürüş). base: o an kayıtlı sürüş listesi
  const finishTrip = (d, base, interrupted) => {
    const t = buildTrip(d, interrupted), n = [t, ...base];
    setTrips(n); persistTrips(n);
    return t;
  };
  // Ekranı sürüşün gerçek durumuna getirir (uygulama yeniden açılınca "Başlat" görünüp kaydı bozmasın)
  const reflectDrive = () => {
    vidRef.current = R.veh || 'v0'; onRef.current = true; setOn(true);
    setLive({ speed: R.last ? R.last.v * 3.6 : 0, dist: R.dist, max: R.max, g: R.maxG, secs: (Date.now() - R.t0) / 1000 });
    setRoute(R.route.slice());
    ensureRecNotice(true);
  };
  const finishInterrupted = (d, list) => {
    driving = false; endedT0 = d.t0; AsyncStorage.removeItem(DKEY).catch(() => {}); hideRecNotice(); setBusy(false);
    if (d.dist < 0.05 || list.some((x) => x.id === String(d.t0))) return; // çok kısa ya da zaten kayıtlı
    finishTrip(d, list, true);
    AlertX.alert('Yarım kalan sürüşün kaydedildi', `${d.dist.toFixed(1)} km. Uygulama sürüş sırasında kapanmış ya da konum takibi durmuş. Kayıt kesildiği ana kadar saklandı. Sık yaşanıyorsa Ayarlar → Bildirimler bölümünden pil kısıtlamasını ve otomatik başlatma iznini aç.`);
  };
  const resumeDrive = async (list) => {
    let running = false;
    try { running = await Location.hasStartedLocationUpdatesAsync(TASK); } catch {}
    if (driving) { if (running || watchSub) reflectDrive(); else finishInterrupted(R, list); return; }
    const snap = await loadSnap();
    if (!snap) { if (running) { try { await Location.stopLocationUpdatesAsync(TASK); } catch {} } hideRecNotice(); setBusy(false); return; }
    if (running) { R = snap; driving = true; reflectDrive(); } else finishInterrupted(snap, list);
  };

  // Yerel modülün kaydettiği otomatik sürüşleri listeye ekler. Diskteki kayıt, liste diske yazıldıktan sonra silinir.
  const importAuto = async (quiet) => {
    if (!ND || driving || !tripsReady.current || importing.current) return [];
    importing.current = true;
    try {
      const raw = mergeRaw(JSON.parse(await ND.takeTrips()));
      if (!raw.length || driving) return [];
      const ids = raw.flatMap((x) => x.ids), made = (await Promise.all(raw.map(async (x) => {
        const v = await vehAt(x.pts.length ? x.pts[0][0] : 0, x.veh);
        if (v !== x.veh) ND.addLog(`arac farkli: kayit ${x.veh}, secili ${v} -> ${v}`).catch(() => {}); // TEŞHİS
        return tripFromPoints(x.pts, v);
      }))).filter(Boolean);
      if (!made.length) { ND.ackTrips(ids); return []; }
      setTrips((p) => { const have = new Set(p.map((t) => t.id)), n = [...made.filter((t) => !have.has(t.id)), ...p].sort((a, b) => b.start - a.start); persistTrips(n).then((ok) => ok && ND.ackTrips(ids)); return n; });
      const vs = askRef.current.vehicles || [], cur = vs.find((v) => v.id === made[0].veh);
      if (!quiet && askRef.current.on && vs.length > 1 && cur) setAskVeh({ ids: made.map((t) => t.id), cur: cur.id, n: made.length }); // araç hatırlatması
      else { setToast(`🚗 ${made.length} sürüş otomatik kaydedildi`); setTimeout(() => setToast(''), 2800); }
      return made;
    } catch { return []; } finally { importing.current = false; }
  };

  // Yerel modül bir sürüş kaydediyorsa Sürüş ekranında canlı gösterir (kayıt yerel modülde sürer, kendiliğinden bitmesi korunur)
  const zero = { speed: 0, dist: 0, max: 0, g: 0, secs: 0 };
  const pollAuto = async () => { if (pollBusy) return; pollBusy = true; try { await pollAutoRun(); } finally { pollBusy = false; } };
  const pollAutoRun = async () => {
    if (!ND || driving || !tripsReady.current || !uiReady.current || AppState.currentState !== 'active') return;
    const gen = autoGen.current;
    try {
      const raw = await ND.getActive(ar.current.id, ar.current.n);
      if (gen !== autoGen.current) return;
      if (!raw) { // kayıt bitti (araçtan indi ya da hareketsiz kaldı): ekranı kapat, bitmiş sürüşü listeye al
        if (ar.current.id) { AR = null; ar.current = { id: '', n: 0 }; setOn(false); setLive(zero); setRoute([]); importAuto(); }
        return;
      }
      const a = JSON.parse(raw);
      if (a.id !== ar.current.id) { AR = null; ar.current = { id: a.id, n: 0 }; }
      if (a.pts.length) AR = replayPoints(a.pts, a.veh, AR);
      ar.current = { id: a.id, n: a.n };
      if (!AR) return;
      setOn(true);
      setLive({ speed: AR.last ? AR.last.v * 3.6 : 0, dist: AR.dist, max: AR.max, g: AR.maxG, secs: (Date.now() - AR.t0) / 1000 });
      setRoute(AR.route.slice());
    } catch (e) { if (ND.addLog) ND.addLog('canli izleme hatasi: ' + String((e && e.message) || e)).catch(() => {}); } // TEŞHİS
  };
  // Canlı gösterilen otomatik kaydı kullanıcı bitirir
  const stopAuto = async () => {
    autoGen.current++;
    try { await ND.stopActive(); } catch {}
    AR = null; ar.current = { id: '', n: 0 };
    setOn(false); setLive(zero); setRoute([]);
    for (let i = 0; i < 20 && importing.current; i++) await new Promise((r) => setTimeout(r, 100));
    const made = await importAuto(true);
    if (made && made.length) { setTab('profile'); setShareTrip(made[0]); } else AlertX.alert('Sürüş çok kısa', 'Kaydedilecek kadar mesafe alınmadı.');
  };

  const start = async () => {
    if (driving) return reflectDrive();
    if (ar.current.id) return; // otomatik kayıt canlı gösteriliyor, ikinci kayıt açma
    vidRef.current = (profile && profile.vid) || 'v0';
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') return AlertX.alert('Konum izni gerekli', 'Sürüşü takip edebilmek için ayarlardan konum iznini aç.');
    await Location.requestBackgroundPermissionsAsync().catch(() => {});
    const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'denied' }));
    if (bg.status !== 'granted') {
      const go = await new Promise((res) => AlertX.alert('Arka planda kayıt kapalı', 'Konum izni "Her zaman izin ver" değil. Uygulamayı arka plana atarsan ya da ekran kapanırsa kayıt durabilir ve sürüş kaybolabilir.', [{ text: 'Ayarları aç', style: 'cancel', onPress: () => { Linking.openSettings(); res(false); } }, { text: 'Yine de başla', onPress: () => res(true) }]));
      if (!go) return;
    }
    R = fresh(vidRef.current); driving = true; lastSave = 0; endedT0 = 0;
    persistDrive(true);
    setLive({ speed: 0, dist: 0, max: 0, g: 0, secs: 0 });
    setRoute([]);
    const mode = await startTracking();
    if (!mode) { driving = false; AsyncStorage.removeItem(DKEY).catch(() => {}); return AlertX.alert('Konum alınamadı', 'Konum servisini ve iznini kontrol edip tekrar dene.'); }
    if (mode === 'fg') { // arka plan takibi başlamadı, ön plana düştü: kullanıcıyı uyar
      AlertX.alert('Arka plan takibi başlatılamadı', 'Sürüş sadece uygulama açıkken ve ekran açıkken kaydedilir. Konum iznini "Her zaman izin ver" yapmayı dene.');
    }
    onRef.current = true; setOn(true); setBusy(true);
    showRecNotice(true);
  };

  const stop = async () => {
    if (ar.current.id) return AlertX.alert('Sürüş bitirilsin mi?', 'Otomatik kaydedilen sürüş şimdi bitirilecek.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Bitir', onPress: stopAuto }]);
    const d = R;
    driving = false; endedT0 = d.t0; // geç gelen konum noktaları artık işlenmez
    try { if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK); } catch {}
    if (watchSub) { watchSub.remove(); watchSub = null; }
    AsyncStorage.removeItem(DKEY).catch(() => {});
    hideRecNotice(); setBusy(false);
    onRef.current = false; setOn(false);
    if (pending.current && pending.current.length) setAsk({ list: pending.current });
    pending.current = null;
    if (d.dist < 0.05) return AlertX.alert('Sürüş çok kısa', 'Kaydedilecek kadar mesafe alınmadı.');
    const t = finishTrip(d, trips, false);
    setTab('profile');
    setTagAsk(t);
  };

  useEffect(() => { if (profile && trips.length && acct === 'in' && link !== 'wait') syncProfile(profile, trips); }, [profile, trips.length, acct, link, moved]);
  const saveProfile = (p0) => { if (profile === null) AsyncStorage.setItem(NKEY, String(NEWS_VERSION)).catch(() => {}); const p = initGarage(p0); setProfile(p); AsyncStorage.setItem(PKEY, JSON.stringify(p)).catch(() => {}); };

  // Hesap bağlama: eski kullanıcı kendi kullanıcı adını sahiplenir, yeni telefonda profil sunucudan geri gelir
  useEffect(() => {
    if (acct !== 'in' || profile === undefined || link !== 'wait' || !online) return;
    if (profile && profile.linked) { setLink('ok'); return; }
    let live = true;
    const tmo = (p) => Promise.race([p, new Promise((_, rj) => setTimeout(() => rj(new Error('timeout')), 15000))]);
    (async () => {
      const done = (v) => { if (live) setLink(v); };
      try {
        const r = await tmo(api('rpc/my_profile', { method: 'POST', body: '{}' }));
        if (!r.ok) return done(profile ? 'ok' : 'err');
        const rows = await r.json(), p = Array.isArray(rows) ? rows[0] : null;
        if (p) {
          if (!profile || profile.username !== p.username) saveProfile({ username: p.username, linked: true, car: p.car_brand ? { brand: p.car_brand, model: p.car_model, year: p.car_year, vtype: p.vehicle_type || 'car' } : undefined });
          else saveProfile({ ...profile, linked: true });
          return done('ok');
        }
        if (profile && profile.username) {
          const c = await (await tmo(api('rpc/claim_profile', { method: 'POST', body: JSON.stringify({ p_username: profile.username, p_device_id: profile.deviceId || '' }) }))).json();
          if (c === 'ok' || c === 'has') { saveProfile({ ...profile, linked: true }); return done('ok'); }
          if (typeof c !== 'string' || c === 'auth') return done('ok');
          if (profile.car && (await tmo(register(profile.username, profile.car))) === 'ok') { saveProfile({ ...profile, linked: true }); return done('ok'); }
          AsyncStorage.removeItem(PKEY).catch(() => {});
          setProfile(null);
          AlertX.alert('Bu kullanıcı adı başka bir hesaba ait', 'Yeni bir kullanıcı adı seç. Sürüşlerin telefonunda kalır.');
        }
        done('need');
      } catch { done(profile ? 'ok' : 'err'); }
    })();
    return () => { live = false; };
  }, [acct, profile === undefined, link]);
  const pickAvatar = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.3, base64: true, allowsEditing: true, aspect: [1, 1] });
      if (res.canceled) return;
      const th = await shrink(res.assets[0].uri, 128);
      saveProfile({ ...profile, avatar: `data:image/jpeg;base64,${res.assets[0].base64}`, thumb: th || undefined });
    } catch {}
  };
  const pickCover = async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsEditing: true, aspect: [4, 3] });
      if (res.canceled) return;
      const d = await shrink(res.assets[0].uri, 800);
      if (d) saveProfile({ ...profile, cover: d }); else AlertX.alert('Fotoğraf hazırlanamadı', 'Başka bir fotoğraf dene.');
    } catch {}
  };
  useEffect(() => { AsyncStorage.getItem(CKEY).then((v) => v && setCellStore((p) => [...new Set([...JSON.parse(v), ...p])])).catch(() => {}); }, []);
  useEffect(() => {
    if (!ready) return;
    const add = cellsOf(trips.map((t) => t.route || []));
    if (!add.length) return;
    setCellStore((p) => { const n = [...new Set([...p, ...add])]; if (n.length === p.length) return p; AsyncStorage.setItem(CKEY, JSON.stringify(n)).catch(() => {}); return n; });
  }, [trips, ready]);
  useEffect(() => {
    if (!pReady || !ready) return;
    const lim = Date.now() - prefs.keepDays * 864e5;
    const need = trips.some((t) => (t.route && t.route.length && t.start < lim) || (t.route && t.route.length > 8 && t.turnsV !== 2) || t.still == null || t.scoreV !== 2);
    if (need) {
      const n = trips.map((t) => {
        let x = t;
        if (x.route && x.route.length > 8 && x.turnsV !== 2) { const r = turnsFromRoute(x.route); x = { ...x, left: r.left, right: r.right, turnsV: 2 }; }
        if (x.still == null) x = { ...x, still: x.avg > 0 ? Math.max(0, x.duration - (x.dist / x.avg) * 3600) : 0 };
        if (x.scoreV !== 2) x = { ...x, score: driveScore(x), scoreV: 2 };
        return x.start < lim && x.route && x.route.length ? { ...x, route: [], pruned: true } : x;
      });
      setTrips(n); persistTrips(n);
    }
  }, [trips, prefs.keepDays, pReady, ready]);
  useEffect(() => {
    AsyncStorage.getItem(SKEY).then((v) => { pLoaded.current = true; if (v) setPrefs((p) => ({ ...p, ...JSON.parse(v) })); setPReady(true); }).catch(() => { pLoaded.current = true; setPReady(true); });
  }, []);
  useEffect(() => { if (pLoaded.current) AsyncStorage.setItem(SKEY, JSON.stringify(prefs)).catch(() => {}); }, [prefs]);
  useEffect(() => {
    if (!online || !profile || !ready) return;
    if (!prefs.visible) { api(`presence?username=eq.${profile.username}`, { method: 'DELETE' }).catch(() => {}); return; }
    const push = async () => {
      if (AppState.currentState !== 'active') return; // arka planda konum alma (pil); son konum sunucuda kalır, uygulama açılınca güncellenir
      try {
        let p;
        try { p = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), new Promise((_, rj) => setTimeout(() => rj(0), 9000))]); } catch { p = await Location.getLastKnownPositionAsync(); }
        if (!p) return;
        const pl = await placeOf(p.coords.latitude, p.coords.longitude);
        await api('presence?on_conflict=username', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ username: profile.username, lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3), car: JSON.stringify({ car: profile.car ? `${profile.car.brand} ${profile.car.model}` : '', d: pl.d, c: pl.c }), updated_at: new Date().toISOString() }) });
      } catch {}
    };
    push(); const id = setInterval(push, 120000);
    const as = AppState.addEventListener('change', (x) => { if (x === 'active') push(); });
    return () => { clearInterval(id); as.remove(); };
  }, [prefs.visible, profile?.username, ready]);
  useEffect(() => {
    if (!ready || !profile || !online) return;
    (async () => {
      let th = profile.thumb;
      if (!th && profile.avatar) {
        try {
          const f = FileSystem.cacheDirectory + 'av.jpg';
          await FileSystem.writeAsStringAsync(f, profile.avatar.split(',')[1], { encoding: FileSystem.EncodingType.Base64 });
          th = await shrink(f, 128);
          if (th) saveProfile({ ...profile, thumb: th });
        } catch {}
      }
      if (th) api(`profiles?username=eq.${profile.username}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ avatar: th }) }).catch(() => {});
    })();
  }, [ready, profile && profile.thumb, profile && profile.avatar]);
  const cells = useMemo(() => [...new Set([...cellStore, ...cellsOf([route])])], [cellStore, route]);
  const badges = useMemo(() => computeBadges({ trips, cells: cellStore, launches, regions }), [trips, cellStore, launches, regions]);
  useEffect(() => {
    if (!pReady || !ready || !profile) return;
    AsyncStorage.getItem(BKEY).then((v) => {
      const old = v ? JSON.parse(v) : null;
      if (!old && trips.length === 0) return;
      const now = { ...(old || {}) }, fresh = badges.filter((b) => b.done && !now[b.id]);
      if (!fresh.length) { if (!old) AsyncStorage.setItem(BKEY, '{}').catch(() => {}); setGot(now); return; }
      fresh.forEach((b) => { now[b.id] = Date.now(); });
      AsyncStorage.setItem(BKEY, JSON.stringify(now)).catch(() => {});
      setGot(now);
      if (old) { setToast(`🏆 Yeni rozet: ${fresh[0].title}${fresh.length > 1 ? ` +${fresh.length - 1}` : ''}`); setTimeout(() => setToast(''), 2800); }
    }).catch(() => {});
  }, [badges, pReady, ready, !!profile]);
  const loadSocial = async () => {
    const j = await rpc('friend_list');
    if (Array.isArray(j)) setSocial({ friends: j.filter((x) => x.rel === 'friend').map((x) => x.uname), incoming: j.filter((x) => x.rel === 'incoming').length });
  };
  useEffect(() => { if (online && acct === 'in' && link === 'ok' && profile && profile.linked) loadSocial(); }, [acct, link, !!profile]);
  useEffect(() => {
    if (!(online && acct === 'in' && link === 'ok' && profile && profile.linked)) return;
    registerPush();
    const sub = Notifications.addPushTokenListener((tk) => { rpc('push_register', { p_token: String(tk.data) }); });
    return () => sub.remove();
  }, [acct, link, !!profile]);
  useEffect(() => {
    if (!pReady) return;
    if (ND && profile) ND.setEnabled(!!prefs.auto, profile.vid || 'v0').catch(() => {});
  }, [prefs.auto, pReady, profile && profile.vid, !!profile]);
  useEffect(() => { if (profile && profile.vid) noteVehicle(profile.vid); }, [profile && profile.vid]);
  useEffect(() => {
    AsyncStorage.getItem(VKEY).then((v) => { vLoaded.current = true; if (v) { const j = JSON.parse(v); setDocsBy(j.by || (j.docs ? { v0: j.docs } : {})); if (j.rem) setRem(j.rem); } }).catch(() => { vLoaded.current = true; });
  }, []);
  useEffect(() => {
    if (!vLoaded.current) return;
    AsyncStorage.setItem(VKEY, JSON.stringify({ by: docsBy, rem })).catch(() => {});
    const id = setTimeout(() => { if (ready) scheduleReminders(docsBy, rem, vehicles); }, 800);
    return () => clearTimeout(id);
  }, [docsBy, rem, vehicles.length, ready]);
  tabRef.current = tab;
  const [mapOn, setMapOn] = useState(false);
  useEffect(() => { if (tab === 'map') setMapOn(true); }, [tab]);
  uiReady.current = !!profile && acct === 'in';
  useEffect(() => { if (!ND) return; const id = setInterval(pollAuto, 2000); return () => clearInterval(id); }, []);
  useEffect(() => {
    if (!pReady || !profile || !ready) return;
    AsyncStorage.getItem(NKEY).then((v) => {
      const seen = v ? parseInt(v, 10) : null;
      const items = NEWS.filter((n) => (seen == null ? n.v === NEWS_VERSION : n.v > seen));
      if (items.length) setNews(items); else if (seen == null) AsyncStorage.setItem(NKEY, String(NEWS_VERSION)).catch(() => {});
    }).catch(() => {});
  }, [pReady, !!profile, ready]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (backStack.length) { backStack[backStack.length - 1](); return true; }
      if (tabRef.current !== 'drive') { setTab('drive'); return true; }
      const now = Date.now();
      if (now - lastBack.current < 2000) return false;
      lastBack.current = now; setToast('Çıkmak için tekrar geri bas'); setTimeout(() => setToast(''), 1800);
      return true;
    });
    return () => sub.remove();
  }, []);
  useEffect(() => { const sub = AppState.addEventListener('change', (x) => { if (x === 'active') { notifyUpdate(); if (driving) reflectDrive(); pollAuto(); importAuto(); if (ND && askRef.current.auto) ND.setEnabled(true, askRef.current.vid).catch(() => {}); } else persistDrive(true); }); return () => sub.remove(); }, []);
  useEffect(() => { AsyncStorage.getItem('@apexdrive_parkmans').then((v) => v && setParkMan(JSON.parse(v))).catch(() => {}); AsyncStorage.removeItem('@apexdrive_parkman').catch(() => {}); }, []);
  useEffect(() => { AsyncStorage.getItem('@apexdrive_parkoff').then((v) => { if (v) setParkOff(v.startsWith('[') ? JSON.parse(v) : [v]); }).catch(() => {}); }, []);
  useEffect(() => { AsyncStorage.getItem(LKEY).then((v) => v && setLaunches(JSON.parse(v))).catch(() => {}); }, []);
  useEffect(() => { AsyncStorage.getItem(CARE).then((v) => setCareAll(v ? JSON.parse(v) : {})).catch(() => setCareAll({})); }, []);
  const saveCare = (vid, nd) => setCareAll((p) => { if (p === null) return p; const n = { ...p, [vid]: nd }; AsyncStorage.setItem(CARE, JSON.stringify(n)).catch(() => {}); return n; });
  const saveLaunch = (r) => setLaunches((p) => { const n = [r, ...p].slice(0, 200); AsyncStorage.setItem(LKEY, JSON.stringify(n)).catch(() => {}); return n; });
  useEffect(() => { if (pReady && ready) scheduleDaily(prefs, trips); }, [pReady, ready, prefs.daily, trips.length]);
  useEffect(() => {
    if (!pReady || !ready || !profile) return;
    const id = setTimeout(() => { scheduleCare(vehicles, trips); pushWidget(profile, trips); }, 1500);
    return () => clearTimeout(id);
  }, [pReady, ready, !!profile, profile && profile.vid, trips.length, vehicles.length, screen, careAll]);
  useEffect(() => {
    if (!pReady || !ready) return;
    notifyUpdate();
    BackgroundTask.registerTaskAsync(UPD_TASK, { minimumInterval: 15 }).catch(() => {});
  }, [pReady, ready]);
  useEffect(() => {
    const go = async (r) => {
      if (!r) return;
      const id = r.notification.request.identifier + ':' + r.notification.date;
      if ((await AsyncStorage.getItem('@apexdrive_resp')) === id) return;
      await AsyncStorage.setItem('@apexdrive_resp', id);
      const d = r.notification.request.content.data || {}, to = d.to;
      if (to === 'update') { setAutoUpd(true); setSettingsOpen(true); } else if (to === 'drive') setTab('drive'); else if (to === 'friends') setScreen('friends'); else if (to === 'club') { setPushClub(d.club || null); setScreen('clubs'); }
    };
    Notifications.getLastNotificationResponseAsync().then(go).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener((r) => { go(r).catch(() => {}); });
    return () => sub.remove();
  }, []);
  const setVeh = (m) => { setTrips((p) => { const n = p.map((t) => (m[t.id] ? { ...t, veh: m[t.id] } : t)); persistTrips(n); return n; }); setMoved((k) => k + 1); };
  const moveTrips = (ids, vid) => {
    const mv = tripsRef.current.filter((t) => ids.includes(t.id) && canMove(t) && (t.veh || 'v0') !== vid);
    if (!mv.length) return;
    setVeh(Object.fromEntries(mv.map((t) => [t.id, vid])));
    clearTimeout(undoT.current);
    setUndo({ prev: Object.fromEntries(mv.map((t) => [t.id, t.veh || 'v0'])), text: `${mv.length} sürüş aktarıldı` });
    undoT.current = setTimeout(() => setUndo(null), 6000);
  };
  const undoMove = () => { clearTimeout(undoT.current); setVeh(undo.prev); setUndo(null); };
  tripsRef.current = trips;
  askRef.current = { on: prefs.autoAsk !== false, vehicles, move: moveTrips, auto: !!prefs.auto, vid: (profile && profile.vid) || 'v0' };
  const updateTrip = (id, patch) => setTrips((p) => { const n = p.map((t) => (t.id === id ? { ...t, ...patch } : t)); persistTrips(n); return n; });
  const del = (id) => { const n = trips.filter((t) => t.id !== id); setTrips(n); persistTrips(n); };

  ME.user = profile ? profile.username : '';
  ME.car = profile && profile.car ? `${profile.car.brand} ${profile.car.model}` : '';
  const shell = (child) => (<SafeAreaProvider><SafeAreaView style={s.root}><StatusBar style={eff === 'light' ? 'dark' : 'light'} />{child}<DialogHost dlg={dlg} onClose={() => setDlg(null)} /></SafeAreaView></SafeAreaProvider>);
  if (profile === undefined || (online && acct === 'loading')) return <View style={s.root} />;
  if (online && acct === 'out') return shell(<LoginScreen onDone={() => { setLink('wait'); setAcct('in'); }} />);
  if (online && link === 'wait' && !(profile && profile.linked)) return shell(<View style={s.center}><ActivityIndicator color={C.accent} /></View>);
  if (online && link === 'err') return shell(<View style={s.center}><Text style={s.itemSub}>Hesabına ulaşılamadı. İnternetini kontrol et.</Text><TouchableOpacity style={s.btn} onPress={() => setLink('wait')}><Text style={s.btnText}>Tekrar dene</Text></TouchableOpacity></View>);
  if (profile === null) return shell(<Welcome onDone={saveProfile} />);
  if (!profile.car) return shell(<Welcome existing={profile} onDone={saveProfile} />);
  const activeV = (profile && profile.vid) || 'v0', vTrips = tripsOf(trips, activeV), allKm = totals(trips).dist + (on ? live.dist : 0);
  const doSignOut = () => AlertX.alert('Çıkış yapılsın mı?', 'Sürüş kayıtların bu telefonda kalır. Tekrar giriş yapınca hesabına bağlanırsın.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Çıkış yap', style: 'destructive', onPress: async () => { await unregisterPush(); await signOut(); setSettingsOpen(false); setAutoUpd(false); setLink('wait'); setAcct('out'); } }]);
  const toggleAuto = async (v) => {
    if (v) {
      const fg = await Location.requestForegroundPermissionsAsync().catch(() => ({ status: 'denied' }));
      if (fg.status === 'granted') await Location.requestBackgroundPermissionsAsync().catch(() => {});
      const bg = await Location.getBackgroundPermissionsAsync().catch(() => ({ status: 'denied' }));
      if (bg.status !== 'granted') return AlertX.alert('Konum izni gerekli', 'Otomatik kayıt için konum izninin "Her zaman izin ver" olması gerekir. Telefon ayarlarından değiştirip tekrar dene.');
      const ar = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACTIVITY_RECOGNITION).catch(() => 'denied');
      if (ar !== 'granted') return AlertX.alert('Fiziksel aktivite izni gerekli', 'Aracın hareketini algılamak için Fiziksel aktivite iznini aç. Telefon ayarlarından değiştirip tekrar dene.');
    }
    setPrefs({ ...prefs, auto: v });
  };
  const runDelete = async () => {
    const fail = () => AlertX.alert('Hesap silinemedi', 'İnternetini kontrol edip tekrar dene. Sorun sürerse sunucuda hesap silme güncellemesi (SQL) eksik olabilir.');
    try {
      const r = await api('rpc/delete_account', { method: 'POST', body: '{}' });
      const j = r.ok ? await r.json() : null;
      if (j !== 'ok') return fail();
    } catch { return fail(); }
    await signOut();
    AsyncStorage.removeItem(PKEY).catch(() => {});
    setSocial({ friends: [], incoming: 0 }); setProfile(null); setSettingsOpen(false); setAutoUpd(false); setLink('wait'); setAcct('out');
  };
  const doDeleteAccount = () => AlertX.alert('Hesap silinsin mi?', 'Hesabın, sıralamadaki kaydın, hikayelerin, mesajların ve kulüp üyeliklerin sunucudan silinir. Kurucusu olduğun kulüplerde başka üye varsa kulüp onlara devredilir, yoksa silinir. Bu telefondaki sürüş kayıtların silinmez. Bu işlem geri alınamaz.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Hesabı sil', style: 'destructive', onPress: () => AlertX.alert('Emin misin?', 'Hesabın kalıcı olarak silinecek.', [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Evet, sil', style: 'destructive', onPress: runDelete }]) }]);
  const selectVehicle = (id) => saveProfile(pickVehicle(profile, id));
  const addVehicle = (v) => saveProfile(withVehicle(profile, v));
  const editVehicle = (id, v) => saveProfile(updateVehicle(profile, id, v));
  const removeVehicle = (id) => {
    if (vehicles.length < 2) return AlertX.alert('Silinemez', 'En az bir aracın olmalı.');
    const v = vehicles.find((x) => x.id === id);
    if (!v) return;
    const n = trips.filter((t) => (t.veh || 'v0') === id).length;
    AlertX.alert('Araç silinsin mi?', `${v.brand} ${v.model}${n ? ` ve ${n} sürüşü silinecek.` : ' silinecek.'}`, [{ text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => {
      if (v.photo) FileSystem.deleteAsync(v.photo, { idempotent: true }).catch(() => {});
      saveProfile(dropVehicle(profile, id));
      setTrips((p) => { const nt = p.filter((t) => (t.veh || 'v0') !== id); persistTrips(nt); return nt; });
      setDocsBy((p) => { const nd = { ...p }; delete nd[id]; return nd; });
    } }]);
  };
  const covered = tab === 'profile' && !!profile.cover && !detailOpen;
  const PCOL = ['#0A84FF', '#FF9500', '#BF5AF2', '#34C759', '#FF453A', '#FFD60A'];
  const parks = vehicles.map((v, i) => {
    const moving = on && v.id === activeV, lt = tripsOf(trips, v.id).reduce((a, t) => (!a || t.start > a.start ? t : a), null), pe = lt && lt.route && lt.route.length ? lt.route[lt.route.length - 1] : null;
    const auto = pe && !parkOff.includes(lt.id) ? { latitude: pe.latitude, longitude: pe.longitude, id: lt.id, t: lt.start + lt.duration * 1000 } : null, man = parkMan[v.id];
    const p0 = !moving && man && (!auto || man.t > auto.t) ? { ...man, id: 'man', manual: true } : moving ? null : auto;
    return { vid: v.id, name: `${v.brand} ${carName(v)}`, short: carName(v), color: PCOL[i % PCOL.length], moving, p: p0 ? { ...p0, when: fmtDate(p0.t) } : null };
  });
  const TABS = [['drive', 'speedometer', 'Sürüş'], ['map', 'map', 'Harita'], ['board', 'trophy', 'Sıralama'], ['vehicle', 'car-sport', 'Garajım'], ['profile', 'person', 'Profil']];
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.root}>
        <StatusBar style={eff === 'light' ? 'dark' : 'light'} />
        {covered && (
          <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 165 }}>
            <Image source={{ uri: profile.cover }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}><Defs><LinearGradient id="cvd" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#000" stopOpacity="0.1" /><Stop offset="1" stopColor="#000" stopOpacity="0.6" /></LinearGradient><LinearGradient id="cvg" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#000" stopOpacity="0.08" /><Stop offset="0.6" stopColor={C.bg} stopOpacity="0.2" /><Stop offset="1" stopColor={C.bg} stopOpacity="1" /></LinearGradient></Defs><Rect x="0" y="0" width="100%" height="100%" fill="url(#cvd)" /><Rect x="0" y="0" width="100%" height="100%" fill="url(#cvg)" /></Svg>
          </View>
        )}
        <View style={s.hdr}>
          <TouchableOpacity onPress={() => { setMenu(true); loadSocial(); }} style={{ padding: 6 }}><Ionicons name="menu" size={28} color={covered ? '#fff' : C.text} /></TouchableOpacity>
          <Text style={[s.hdrT, covered && { color: '#fff' }]}>ApexDrive</Text>
          {tab === 'profile' && !detailOpen && <TouchableOpacity onPress={() => setProfEdit(true)} style={{ marginLeft: 'auto', padding: 6, marginRight: 4 }}><Ionicons name="create-outline" size={26} color={covered ? '#fff' : C.text} /></TouchableOpacity>}
        </View>
        <View style={{ flex: 1 }}>
          {tab === 'drive' && <Drive on={on} live={live} onStart={start} onStop={stop} auto={prefs.auto} onAuto={toggleAuto} ask={prefs.autoAsk !== false} onAsk={(v) => setPrefs({ ...prefs, autoAsk: v })} />}
          {(mapOn || tab === 'map') && <View style={tab === 'map' ? { flex: 1 } : { display: 'none' }}><MapTab active={tab === 'map'} route={route} cells={cells} on={on} region={cur} regions={regions} name={profile.username} totalKm={allKm} prefs={prefs} setPrefs={setPrefs} profile={profile} openAdd={(k) => setAddMedia({ key: k })} addHere={(k, nm) => pickMedia(k, nm)} delMedia={delMedia} onPan={(la, lo) => checkRef.current(la, lo)} parks={parks} onParkOff={(it) => { if (it.p.manual) setParkMan((prev) => { const n = { ...prev }; delete n[it.vid]; AsyncStorage.setItem('@apexdrive_parkmans', JSON.stringify(n)).catch(() => {}); return n; }); else setParkOff((prev) => { const n = [...prev.slice(-40), it.p.id]; AsyncStorage.setItem('@apexdrive_parkoff', JSON.stringify(n)).catch(() => {}); return n; }); }} onParkSet={(vid, p) => setParkMan((prev) => { const n = { ...prev, [vid]: { latitude: p.latitude, longitude: p.longitude, t: Date.now() } }; AsyncStorage.setItem('@apexdrive_parkmans', JSON.stringify(n)).catch(() => {}); return n; })} /></View>}
          {tab === 'board' && <Board me={profile} friends={social.friends} />}
          {tab === 'vehicle' && <GarageTab vehicles={vehicles} activeV={activeV} trips={trips} careAll={careAll} saveCare={saveCare} docsBy={docsBy} setDocsBy={setDocsBy} rem={rem} setRem={setRem} onSelect={selectVehicle} onAdd={addVehicle} onEdit={editVehicle} onRemove={removeVehicle} openCare={(vid, tab) => setCareOpen({ vid, tab })} />}
          {tab === 'profile' && <Profile rates={fuelRates(careAll && careAll[activeV], vehicles.find((x) => x.id === activeV))} me={profile} launches={launches.filter((r) => (r.veh || 'v0') === activeV)} trips={vTrips} terr={cellStore.length} onUpdate={updateTrip} onAvatar={pickAvatar} onCover={pickCover} onDelete={del} onMove={moveTrips} onDetail={setDetailOpen} editing={profEdit} onEditClose={() => setProfEdit(false)} />}
        </View>
        <View style={s.navWrap} pointerEvents="box-none">
          <View style={s.pill}>
            {TABS.map(([k, ic, l]) => {
              const a = tab === k;
              return (
                <TouchableOpacity key={k} onPress={() => setTab(k)} style={[s.navItem, a && s.navActive]}>
                  <Ionicons name={a ? ic : ic + '-outline'} size={22} color={a ? C.text : C.dim} />
                  {a && <Text style={s.navText} numberOfLines={1} adjustsFontSizeToFit>{l}</Text>}
                </TouchableOpacity>
              );
            })}
          </View>
          <TouchableOpacity style={s.fab} onPress={on ? stop : start}>
            <Ionicons name={on ? 'stop' : 'play'} size={26} color={on ? '#FF6B6B' : C.accent} />
          </TouchableOpacity>
        </View>
        <Modal visible={menu} transparent animationType="fade" onRequestClose={() => setMenu(false)}>
          <View style={s.dBg}>
            <View style={s.dPanel}>
              <Text style={[s.title, { marginBottom: 24 }]}>Menü</Text>
              {[['friends', 'person-add', 'Arkadaşlar'], ['clubs', 'people', 'Kulüpler'], ['launch', 'speedometer', 'Launch Control'], ['achv', 'trophy', 'Başarımlar'], ['explore', 'compass', 'Keşif'], ['monthly', 'stats-chart', 'Özet']].map(([k, ic, l]) => (
                <TouchableOpacity key={k} style={s.dItem} onPress={() => { setMenu(false); setScreen(k); }}><Ionicons name={ic} size={24} color={C.accent} /><Text style={s.itemTitle}>{l}</Text>{k === 'friends' && social.incoming > 0 && <View style={{ backgroundColor: '#FF453A', borderRadius: 11, minWidth: 22, height: 22, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}><Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{social.incoming}</Text></View>}</TouchableOpacity>
              ))}
              <View style={{ flex: 1 }} />
              <View style={{ height: 1, backgroundColor: C.line, marginBottom: 6 }} />
              <TouchableOpacity style={s.dItem} onPress={() => { setMenu(false); setScreen('custom'); }}>
                <Ionicons name="color-palette-outline" size={24} color={C.accent} /><Text style={s.itemTitle}>Özelleştirme</Text>
              </TouchableOpacity>
              <TouchableOpacity style={s.dItem} onPress={() => { setMenu(false); setSettingsOpen(true); }}>
                <Ionicons name="settings-outline" size={24} color={C.accent} /><Text style={s.itemTitle}>Ayarlar</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={() => setMenu(false)} />
          </View>
        </Modal>
        {screen === 'friends' && <FriendsScreen me={profile} onClose={() => setScreen(null)} onChanged={loadSocial} />}
        {screen === 'clubs' && <ClubsScreen me={profile} openId={pushClub} onClose={() => { setScreen(null); setPushClub(null); }} />}
        {screen === 'launch' && <LaunchScreen vehicle={profile.car} runs={launches.filter((r) => (r.veh || 'v0') === activeV)} onSave={(r) => saveLaunch({ ...r, veh: activeV })} onClose={() => setScreen(null)} />}
        {screen === 'custom' && <CustomizeScreen prefs={prefs} setPrefs={setPrefs} light={eff === 'light'} vt={profile.car && profile.car.vtype === 'moto' ? 'moto' : 'car'} onClose={() => setScreen(null)} />}
        {screen === 'explore' && <ExploreScreen regions={regions} onClose={() => setScreen(null)} />}
        {screen === 'achv' && <AchvScreen badges={badges} got={got} trips={trips} onClose={() => setScreen(null)} />}
        {screen === 'monthly' && <MonthlyScreen trips={vTrips} name={profile.username} car={profile.car} onClose={() => setScreen(null)} />}
        {careOpen && <CareScreen vehicle={vehicles.find((x) => x.id === careOpen.vid) || profile.car} vid={careOpen.vid} driven={totals(tripsOf(trips, careOpen.vid)).dist + (on && careOpen.vid === activeV ? live.dist : 0)} odoNow={odoOf(careAll && careAll[careOpen.vid], trips, careOpen.vid)} all={careAll} onSave={saveCare} tab={careOpen.tab} onClose={() => setCareOpen(null)} />}
        {tagAsk && <TagSheet title="Bu sürüş neydi?" cur={null} onPick={(g) => { if (g) updateTrip(tagAsk.id, { tag: g }); setShareTrip(tagAsk); setTagAsk(null); }} onClose={() => { setShareTrip(tagAsk); setTagAsk(null); }} />}
        {shareTrip && <ShareSheet t={shareTrip} onClose={() => setShareTrip(null)} />}
        {settingsOpen && <SettingsModal prefs={prefs} setPrefs={setPrefs} autoCheck={autoUpd} username={profile.username} email={sess.user && sess.user.email} onSignOut={doSignOut} onDeleteAccount={doDeleteAccount} onClose={() => { setSettingsOpen(false); setAutoUpd(false); }} />}
        {askVeh && <VehicleAsk info={askVeh} vehicles={vehicles} onPick={(id) => { if (id !== askVeh.cur) moveTrips(askVeh.ids, id); setAskVeh(null); }} onClose={() => setAskVeh(null)} />}
        {!!undo && <View style={s.toastW} pointerEvents="box-none"><View style={[s.toast, { flexDirection: 'row', alignItems: 'center', gap: 16 }]}><Text style={s.toastT}>{undo.text}</Text><TouchableOpacity onPress={undoMove} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={[s.toastT, { color: C.accent, fontWeight: '800' }]}>Geri al</Text></TouchableOpacity></View></View>}
        {!!toast && <View style={s.toastW} pointerEvents="none"><View style={s.toast}><Text style={s.toastT}>{toast}</Text></View></View>}
        {news && <NewsSheet items={news} onClose={() => { AsyncStorage.setItem(NKEY, String(NEWS_VERSION)).catch(() => {}); setNews(null); }} />}
        <DialogHost dlg={dlg} onClose={() => setDlg(null)} />
        {addMedia && <MediaAddSheet regions={regions} cur={cur} recent={addMedia.recent || []} initKey={addMedia.key} onPick={(key, nm) => { setAddMedia(null); pickMedia(key, nm); }} onClose={() => setAddMedia(null)} />}
        <Modal visible={!!ask} transparent animationType="fade" onRequestClose={() => setAsk(null)}>
          <View style={s.modalBg}>
            <View style={s.modal}>
              <Text style={s.h1}>{ask && ask.list.length > 1 ? `${ask.list.length} yeni bölge keşfettin` : ask && ask.list[0].name}</Text>
              <Text style={[s.itemSub, { marginBottom: 18 }]}>{ask && ask.list.length > 1 ? `${ask.list.map((x) => x.name).join(', ')}. İstersen bu yerlere fotoğraf ya da video ekleyebilirsin. Zorunlu değil.` : 'Yeni bir bölgeye girdin. İstersen bu bölge için fotoğraf ya da video ekleyebilirsin. Zorunlu değil.'}</Text>
              <TouchableOpacity style={s.btn} onPress={() => { const l = ask.list; setAsk(null); setAddMedia({ key: l[0].key, recent: l.map((x) => x.key) }); }}><Text style={s.btnText}>Fotoğraf / video ekle</Text></TouchableOpacity>
              <TouchableOpacity style={[s.btn, { backgroundColor: C.line, marginTop: 10 }]} onPress={() => setAsk(null)}><Text style={[s.btnText, { color: C.text }]}>Şimdi değil</Text></TouchableOpacity>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

export default function App() {
  const [intro, setIntro] = useState(true), [ready, setReady] = useState(false);
  useEffect(() => { const id = setTimeout(() => setReady(true), 3500); return () => clearTimeout(id); }, []);
  return (
    <View style={{ flex: 1, backgroundColor: '#0B2B4A' }}>
      <AppInner ready={ready} />
      {intro && <Intro onDone={() => { setIntro(false); setReady(true); }} />}
    </View>
  );
}

const mk = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  speed: { color: C.text, fontSize: 112, fontWeight: '800', fontVariant: ['tabular-nums'] },
  speedUnit: { color: C.dim, fontSize: 18, marginTop: -8 },
  row: { flexDirection: 'row', width: '100%', gap: 12, marginBottom: 12 },
  btn: { backgroundColor: C.accent, borderRadius: 28, paddingVertical: 16, width: '100%', alignItems: 'center', marginTop: 16 },
  btnText: { color: '#06101F', fontSize: 17, fontWeight: '800' },
  hint: { color: C.dim, fontSize: 13, textAlign: 'center', marginTop: 14 },
  h1: { color: C.text, fontSize: 20, fontWeight: '700', marginBottom: 12 },
  item: { backgroundColor: C.card, borderRadius: 24, padding: 16, marginBottom: 10 },
  itemTitle: { color: C.text, fontSize: 15, fontWeight: '600' },
  itemSub: { color: C.dim, fontSize: 13, marginTop: 4 },
  map: { flex: 1 },
  chip: { position: 'absolute', bottom: 100, left: 12, right: 12, backgroundColor: C.card, borderRadius: 24, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  thumb: { width: 44, height: 44, borderRadius: 10, backgroundColor: C.line },
  modalBg: { flex: 1, backgroundColor: '#000A', justifyContent: 'center', padding: 24 },
  modal: { backgroundColor: C.card, borderRadius: 20, padding: 22 },
  title: { color: C.text, fontSize: 32, fontWeight: '800', fontStyle: 'italic', marginBottom: 16 },
  sec: { color: C.text, fontSize: 22, fontWeight: '700', marginTop: 22, marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 4 },
  card: { flexBasis: '47%', flexGrow: 1, backgroundColor: C.card, borderRadius: 28, padding: 18 },
  cLabel: { color: C.dim, fontSize: 14, marginTop: 14 },
  cValue: { color: C.text, fontSize: 30, fontWeight: '700', marginTop: 4 },
  cUnit: { color: C.dim, fontSize: 15, fontWeight: '400' },
  speedBox: { alignItems: 'center', marginBottom: 20 },
  rank: { color: C.accent, fontSize: 20, fontWeight: '800', width: 38 },
  name: { color: C.text, fontSize: 24, fontWeight: '800', fontStyle: 'italic' },
  avatar: { width: 76, height: 76, borderRadius: 38, backgroundColor: C.card, borderWidth: 2, borderColor: C.accent },
  logo: { width: 120, height: 120, borderRadius: 28, alignSelf: 'center', marginBottom: 24 },
  input: { backgroundColor: C.card, color: C.text, borderRadius: 24, padding: 16, fontSize: 17, marginTop: 16 },
  bar: { flexDirection: 'row', height: 44, borderRadius: 14, overflow: 'hidden', marginTop: 14 },
  barText: { color: '#fff', fontWeight: '700' },
  navWrap: { position: 'absolute', left: 16, right: 16, bottom: 24, flexDirection: 'row', alignItems: 'center', gap: 10 },
  pill: { flex: 1, flexDirection: 'row', backgroundColor: C.card, borderRadius: 40, padding: 6, justifyContent: 'space-between' },
  navItem: { flex: 1, height: 52, borderRadius: 30, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  navActive: { backgroundColor: C.sel, flex: 2.4 },
  navText: { color: C.text, fontSize: 15, fontWeight: '600' },
  fab: { width: 58, height: 58, borderRadius: 29, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  seg: { position: 'absolute', top: 12, alignSelf: 'center', flexDirection: 'row', backgroundColor: C.card, borderRadius: 24, padding: 4 },
  segBtn: { paddingVertical: 8, paddingHorizontal: 9, borderRadius: 20 },
  segActive: { backgroundColor: C.sel },
  segText: { color: C.dim, fontWeight: '600', fontSize: 12 },
  terr: { position: 'absolute', top: 64, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: C.card + 'EE', borderRadius: 32, paddingVertical: 8, paddingHorizontal: 14 },
  tav: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#5A2D25', alignItems: 'center', justifyContent: 'center' },
  tavT: { color: C.text, fontWeight: '800' },
  tname: { color: C.text, fontSize: 15, fontWeight: '800', letterSpacing: 0.5, flexShrink: 1 },
  tsub: { color: C.dim, fontSize: 11 },
  gCard: { width: 150, backgroundColor: C.card, borderRadius: 24, padding: 14, gap: 4, borderWidth: 2, borderColor: 'transparent' },
  tkm: { color: C.text, fontSize: 16, fontWeight: '700' },
  pAv: { width: 54, height: 54, borderRadius: 27, backgroundColor: C.card, borderWidth: 2, borderColor: C.line, alignItems: 'center', justifyContent: 'center', marginVertical: 6 },
  pLetter: { color: C.accent, fontSize: 20, fontWeight: '800' },
  pBlock: { width: '92%', backgroundColor: C.card, borderTopLeftRadius: 14, borderTopRightRadius: 14, borderWidth: 1, borderBottomWidth: 0, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  fpill: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.card, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 10 },
  shL: { color: '#FFFFFFCC', fontSize: 13 },
  shV: { color: '#fff', fontSize: 34, fontWeight: '800' },
  shBrand: { color: '#fff', fontSize: 22, fontWeight: '800', fontStyle: 'italic' },
  dot: { width: 44, height: 44, borderRadius: 22, borderWidth: 2 },
  addFab: { position: 'absolute', right: 16, bottom: 94, width: 58, height: 58, borderRadius: 18, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  locBtn: { position: 'absolute', right: 16, bottom: 252, width: 48, height: 48, borderRadius: 24, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  parkBtn: { position: 'absolute', right: 16, bottom: 312, width: 48, height: 48, borderRadius: 24, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  satBtn: { position: 'absolute', right: 16, bottom: 192, width: 48, height: 48, borderRadius: 24, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  hdr: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingTop: 4 },
  hdrT: { color: C.text, fontSize: 18, fontWeight: '800', fontStyle: 'italic', marginLeft: 6 },
  dBg: { flex: 1, flexDirection: 'row', backgroundColor: '#0009' },
  dPanel: { width: 280, backgroundColor: C.bg, padding: 20, paddingTop: 56, paddingBottom: 28 },
  dItem: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 16 },
  rbar: { height: 6, borderRadius: 3, backgroundColor: C.line, marginTop: 10, overflow: 'hidden' },
  rfill: { height: 6, backgroundColor: C.accent },
  sthumb: { width: 110, height: 140, borderRadius: 16, marginRight: 10, backgroundColor: C.line },
  dlgBg: { flex: 1, backgroundColor: '#000B', alignItems: 'center', justifyContent: 'center', padding: 28 },
  dlg: { width: '100%', maxWidth: 340, backgroundColor: C.card, borderRadius: 28, padding: 22, borderWidth: 1, borderColor: C.line },
  dlgT: { color: C.text, fontSize: 19, fontWeight: '800' },
  dlgM: { color: C.dim, fontSize: 15, marginTop: 8, lineHeight: 21 },
  dlgB: { flex: 1, borderRadius: 20, paddingVertical: 13, alignItems: 'center' },
  dlgBT: { fontWeight: '700', fontSize: 15 },
  pvTop: { position: 'absolute', top: 40, left: 20, right: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rcLbl: { position: 'absolute', fontSize: 12 },
  rcBox: { borderWidth: 1, borderRadius: 12, padding: 10, backgroundColor: '#0006' },
  rcBig: { fontSize: 26, fontWeight: '600' },
  rcBig2: { fontSize: 19, fontWeight: '600' },
  rcMid: { fontSize: 16 },
  rcSm: { fontSize: 12 },
  rcSign: { width: 46, height: 46, borderRadius: 23, borderWidth: 4, borderColor: '#E5483E', alignItems: 'center', justifyContent: 'center', backgroundColor: '#000A' },
  rcSignT: { color: '#fff', fontWeight: '800', fontSize: 17 },
  rcBar: { flexDirection: 'row', height: 4, borderRadius: 2, overflow: 'hidden', marginTop: 8 },
  rcPanel: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, paddingVertical: 10, backgroundColor: '#0006' },
  rcGauge: { width: 58, height: 58, borderRadius: 29, borderWidth: 3, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0006' },
  rcPill: { borderRadius: 14, padding: 12, backgroundColor: '#0006' },
  rcTile: { borderWidth: 1.5, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: '#0006' },
  edTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 6 },
  edOk: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.accent, borderRadius: 22, paddingVertical: 9, paddingHorizontal: 16 },
  edTools: { position: 'absolute', right: 8, top: 8, gap: 10 },
  edBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#000A', alignItems: 'center', justifyContent: 'center' },
  edTxt: { fontSize: 28, fontWeight: '800', textShadowColor: '#000A', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 } },
  edTrash: { position: 'absolute', bottom: 14, left: '50%', marginLeft: -30, width: 60, height: 60, borderRadius: 30, backgroundColor: '#000B', alignItems: 'center', justifyContent: 'center' },
  sbadge: { position: 'absolute', right: 14, bottom: 6, color: '#fff', fontWeight: '800', fontSize: 18 },
  cvTop: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderBottomWidth: 1, borderBottomColor: C.line },
  cvBar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: C.line },
  cvIn: { flex: 1, backgroundColor: C.card, borderRadius: 22, paddingHorizontal: 14, paddingVertical: 10, color: C.text, fontSize: 16, maxHeight: 110 },
  cvIc: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  bub: { maxWidth: '84%', backgroundColor: C.card, borderRadius: 20, padding: 10, marginBottom: 8, alignSelf: 'flex-start' },
  stkCell: { width: 62, height: 62, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  camBadge: { position: 'absolute', right: 0, bottom: 0, width: 30, height: 30, borderRadius: 15, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  chk: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: C.dim, alignItems: 'center', justifyContent: 'center' },
  pinBar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.line },
  editBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: C.card },
  svTop: { position: 'absolute', top: 40, left: 20, right: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  svCap: { position: 'absolute', bottom: 100, left: 20, right: 20, alignItems: 'center', gap: 10 },
  svMusic: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#000A', borderRadius: 20, paddingVertical: 8, paddingHorizontal: 14, maxWidth: '100%' },
  svBtn: { position: 'absolute', bottom: 34, minWidth: 50, height: 50, borderRadius: 25, backgroundColor: '#000A', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 14 },
  stBar: { position: 'absolute', left: 16, right: 16, bottom: 100, flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 28, padding: 12 },
  stAdd: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: C.accent, borderRadius: 22, paddingVertical: 9, paddingHorizontal: 16 },
  meTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 8 },
  meTxt: { color: '#fff', fontSize: 18, fontWeight: '700' },
  meColor: { width: 44, height: 44, borderRadius: 22, borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  meSty: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#000A', alignItems: 'center', justifyContent: 'center' },
  meLen: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  msT: { color: '#fff', fontWeight: '800', fontSize: 18, marginTop: 8, textAlign: 'center', textShadowColor: '#0008', textShadowRadius: 6 },
  msA: { color: '#fff', fontSize: 15, opacity: 0.9, textAlign: 'center', textShadowColor: '#0008', textShadowRadius: 6 },
  msLabel: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 12, padding: 8, gap: 10 },
  vOut: { width: 250, height: 250, borderRadius: 125, backgroundColor: '#0c0c0e', alignItems: 'center', justifyContent: 'center' },
  vR1: { width: 214, height: 214, borderRadius: 107, borderWidth: 2, borderColor: '#2a2a2e', alignItems: 'center', justifyContent: 'center' },
  vR2: { width: 176, height: 176, borderRadius: 88, borderWidth: 2, borderColor: '#3a3a40', alignItems: 'center', justifyContent: 'center' },
  vArt: { width: 120, height: 120, borderRadius: 60 },
  lcBig: { color: C.text, fontSize: 72, fontWeight: '800', fontVariant: ['tabular-nums'] },
  lcRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 },
  toastW: { position: 'absolute', left: 0, right: 0, bottom: 110, alignItems: 'center' },
  toast: { backgroundColor: '#000D', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  toastT: { color: '#fff', fontSize: 14 },
  newsDot: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  newsT: { color: C.dim, fontSize: 16, lineHeight: 24 },
  nbBar: { position: 'absolute', top: 64, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.card + 'EE', borderRadius: 26, paddingVertical: 8, paddingHorizontal: 10 },
  nbAv: { width: 48, height: 48, borderRadius: 24, borderWidth: 3, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  nbName: { color: C.text, fontSize: 11, marginTop: 3, maxWidth: 62 },
});
s = mk();
