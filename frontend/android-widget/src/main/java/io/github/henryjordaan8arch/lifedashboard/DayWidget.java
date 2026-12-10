package io.github.henryjordaan8arch.lifedashboard;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.widget.RemoteViews;
import java.util.Calendar;

/**
 * The home-screen widget: a fixed header and today's timeline as a scrolling list of slices
 * (DayWidgetService), drawn by DayWidgetRenderer from what the app last saved.
 */
public class DayWidget extends AppWidgetProvider {
    static final String PREFS = "day_widget";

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

    static String data(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("data", null);
    }

    static boolean dark(Context context, String json) {
        boolean systemDark = (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        return DayWidgetRenderer.isDark(json, systemDark);
    }

    /** Widget width in px, and the scale to draw at (device density, capped so bitmaps stay small). */
    static float[] size(Context context, AppWidgetManager manager, int id) {
        Bundle o = manager.getAppWidgetOptions(id);
        int wDp = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0);
        if (wDp <= 0) wDp = 320;
        float scale = Math.min(context.getResources().getDisplayMetrics().density, 2.75f);
        return new float[] {Math.round(wDp * scale), scale};
    }

    static void draw(Context context, AppWidgetManager manager, int id) {
        String json = data(context);
        boolean dark = dark(context, json);
        float[] sz = size(context, manager, id);
        Calendar now = Calendar.getInstance();

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.day_widget);
        views.setInt(android.R.id.background, "setBackgroundResource", dark ? R.drawable.day_widget_bg_dark : R.drawable.day_widget_bg_light);
        Bitmap header = DayWidgetRenderer.renderHeader(json, (int) sz[0], sz[1], dark, now);
        header.setDensity(Math.round(160 * sz[1]));
        views.setImageViewBitmap(R.id.day_widget_header, header);

        Intent service = new Intent(context, DayWidgetService.class);
        service.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        service.setData(Uri.parse(service.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.day_widget_list, service);

        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        views.setOnClickPendingIntent(R.id.day_widget_header, pi);
        // rows fill in nothing, so the template can stay immutable
        views.setPendingIntentTemplate(R.id.day_widget_list,
            PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        // open on an hour before now
        DayWidgetRenderer.Timeline t = DayWidgetService.timeline(context, manager, id);
        int nowMin = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        views.setScrollPosition(R.id.day_widget_list, t.sliceFor(Math.max(0, nowMin - 60)));

        manager.updateAppWidget(id, views);
        manager.notifyAppWidgetViewDataChanged(id, R.id.day_widget_list);
    }
}
