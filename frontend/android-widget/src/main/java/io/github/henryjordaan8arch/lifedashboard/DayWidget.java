package io.github.henryjordaan8arch.lifedashboard;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.widget.RemoteViews;
import java.util.Calendar;

/** The home-screen widget: today's timeline, drawn by DayWidgetRenderer from what the app last saved. */
public class DayWidget extends AppWidgetProvider {
    static final String PREFS = "day_widget";
    /** RemoteViews refuse very large bitmaps; stay well under the limit. */
    private static final double MAX_BYTES = 6_000_000;

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) draw(context, manager, id);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        draw(context, manager, id);
    }

    static void refreshAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : manager.getAppWidgetIds(new ComponentName(context, DayWidget.class))) draw(context, manager, id);
    }

    static void draw(Context context, AppWidgetManager manager, int id) {
        Bundle o = manager.getAppWidgetOptions(id);
        int wDp = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        int hDp = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0);
        if (wDp <= 0) wDp = 320;
        if (hDp <= 0) hDp = 360;
        float scale = context.getResources().getDisplayMetrics().density;
        if ((double) wDp * hDp * scale * scale * 4 > MAX_BYTES) scale = (float) Math.sqrt(MAX_BYTES / (wDp * hDp * 4.0));

        String json = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("data", null);
        boolean systemDark = (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        Bitmap bmp = DayWidgetRenderer.render(json, Math.round(wDp * scale), Math.round(hDp * scale), scale,
            DayWidgetRenderer.isDark(json, systemDark), Calendar.getInstance());

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.day_widget);
        views.setImageViewBitmap(R.id.day_widget_image, bmp);
        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        views.setOnClickPendingIntent(R.id.day_widget_image,
            PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        manager.updateAppWidget(id, views);
    }
}
