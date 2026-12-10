package io.github.henryjordaan8arch.lifedashboard;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Tells the app's screens (src/mobile/ota.ts) which native shell they run in. */
@CapacitorPlugin(name = "NativeInfo")
public class NativeInfoPlugin extends Plugin {
    @PluginMethod
    public void get(PluginCall call) {
        JSObject out = new JSObject();
        out.put("nativeLevel", MainActivity.NATIVE_LEVEL);
        call.resolve(out);
    }
}
