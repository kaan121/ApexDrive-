package expo.modules.apexwidget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.graphics.Color
import android.widget.RemoteViews

class ApexWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    for (id in ids) manager.updateAppWidget(id, build(context))
  }

  companion object {
    const val PREFS = "apexwidget"

    fun build(context: Context): RemoteViews {
      val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val views = RemoteViews(context.packageName, R.layout.apex_widget)
      views.setTextViewText(R.id.aw_km, p.getString("km", "—") ?: "—")
      views.setTextViewText(R.id.aw_car, p.getString("car", "") ?: "")
      views.setTextViewText(R.id.aw_care, p.getString("care", "Uygulamayı bir kez aç") ?: "")
      val color = try { Color.parseColor(p.getString("color", "#9A9AA3") ?: "#9A9AA3") } catch (e: Exception) { Color.GRAY }
      views.setTextColor(R.id.aw_care, color)
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      if (launch != null) {
        val pi = PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        views.setOnClickPendingIntent(R.id.aw_root, pi)
      }
      return views
    }

    fun refresh(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, ApexWidgetProvider::class.java))
      for (id in ids) manager.updateAppWidget(id, build(context))
    }
  }
}
