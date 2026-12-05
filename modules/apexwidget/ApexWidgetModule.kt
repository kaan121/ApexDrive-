package expo.modules.apexwidget

import android.content.Context
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ApexWidgetModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApexWidget")

    Function("setData") { km: String, car: String, care: String, color: String ->
      val ctx = appContext.reactContext
      if (ctx != null) {
        ctx.getSharedPreferences(ApexWidgetProvider.PREFS, Context.MODE_PRIVATE).edit()
          .putString("km", km)
          .putString("car", car)
          .putString("care", care)
          .putString("color", color)
          .apply()
        ApexWidgetProvider.refresh(ctx)
      }
      ctx != null
    }
  }
}
