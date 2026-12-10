package io.github.henryjordaan8arch.lifedashboard;

import android.content.Context;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The app (src/mobile/widget.ts) hands the widget the day's timeline as JSON. */
@CapacitorPlugin(name = "DayWidget")
public class DayWidgetPlugin extends Plugin {
    @PluginMethod
    public void update(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("no data");
            return;
        }
        getContext().getSharedPreferences(DayWidget.PREFS, Context.MODE_PRIVATE).edit().putString("data", data).apply();
        DayWidget.refreshAll(getContext());
        call.resolve();
    }
}
