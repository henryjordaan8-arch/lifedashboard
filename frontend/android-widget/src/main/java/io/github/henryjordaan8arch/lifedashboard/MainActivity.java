package io.github.henryjordaan8arch.lifedashboard;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/** Capacitor's activity, plus the bridge that feeds the home-screen widget. */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DayWidgetPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
