package io.github.henryjordaan8arch.lifedashboard;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/** Capacitor's activity, plus the bridges for the home-screen widget and over-the-air updates. */
public class MainActivity extends BridgeActivity {
    /**
     * Raise this whenever the native side changes (this folder, a new Capacitor plugin, the
     * manifest): over-the-air updates built after that then wait for the new APK. The workflow
     * reads it from here.
     */
    public static final int NATIVE_LEVEL = 1;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DayWidgetPlugin.class);
        registerPlugin(NativeInfoPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
