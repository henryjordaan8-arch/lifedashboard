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
    static final String ACTION_DAY = "io.github.henryjordaan8arch.lifedashboard.WIDGET_DAY";
    static final String EXTRA_STEP = "step";
    /** how far the ‹ › buttons go: the days the app hands over (widget.ts) */
    static final int MIN_OFFSET = -1, MAX_OFFSET = 6;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_DAY.equals(intent.getAction())) {
            int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
            if (id != AppWidgetManager.INVALID_APPWIDGET_ID) {
                int step = intent.getIntExtra(EXTRA_STEP, 0);
                int offset = step == 0 ? 0 : Math.max(MIN_OFFSET, Math.min(MAX_OFFSET, offset(context, id) + step));
                context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putInt("offset_" + id, offset)
                    .putString("offset_set_" + id, DayWidgetRenderer.iso(Calendar.getInstance()))
                    .apply();
                draw(context, AppWidgetManager.getInstance(context), id);
            }
            return;
        }
        super.onReceive(context, intent);
    }

    /** Days from today this widget shows; back to today once the day it was set on has passed. */
    static int offset(Context context, int id) {
        android.content.SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!DayWidgetRenderer.iso(Calendar.getInstance()).equals(prefs.getString("offset_set_" + id, ""))) return 0;
        return prefs.getInt("offset_" + id, 0);
    }

    static Calendar shownDay(Context context, int id) {
        Calendar c = Calendar.getInstance();
        c.add(Calendar.DAY_OF_MONTH, offset(context, id));
        return c;
    }

    private static PendingIntent dayIntent(Context context, int id, int step) {
        Intent i = new Intent(context, DayWidget.class);
        i.setAction(ACTION_DAY);
        i.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        i.putExtra(EXTRA_STEP, step);
        i.setData(Uri.parse("lifedashboard://widget/" + id + "/" + step)); // distinct per button
        return PendingIntent.getBroadcast(context, id * 4 + step + 1, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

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
        wDp -= 84; // the ‹ › buttons beside the header take the rest
        float scale = Math.min(context.getResources().getDisplayMetrics().density, 2.75f);
        return new float[] {Math.round(wDp * scale), scale};
    }

    static void draw(Context context, AppWidgetManager manager, int id) {
        String json = data(context);
        boolean dark = dark(context, json);
        float[] sz = size(context, manager, id);
        Calendar now = Calendar.getInstance();
        Calendar shown = shownDay(context, id);
        int offset = offset(context, id);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.day_widget);
        views.setInt(android.R.id.background, "setBackgroundResource", dark ? R.drawable.day_widget_bg_dark : R.drawable.day_widget_bg_light);
        Bitmap header = DayWidgetRenderer.renderHeader(json, (int) sz[0], sz[1], dark, now, shown);
        header.setDensity(Math.round(160 * sz[1]));
        views.setImageViewBitmap(R.id.day_widget_header, header);

        // ‹ › step between days; the buttons dim at the ends of the range
        int ink = dark ? 0xFFF5F5F3 : 0xFF0B0B0B, faint = dark ? 0x40F5F5F3 : 0x400B0B0B;
        int btnBg = dark ? R.drawable.day_widget_btn_dark : R.drawable.day_widget_btn_light;
        views.setInt(R.id.day_widget_prev, "setBackgroundResource", btnBg);
        views.setInt(R.id.day_widget_next, "setBackgroundResource", btnBg);
        views.setTextColor(R.id.day_widget_prev, offset > MIN_OFFSET ? ink : faint);
        views.setTextColor(R.id.day_widget_next, offset < MAX_OFFSET ? ink : faint);
        views.setOnClickPendingIntent(R.id.day_widget_prev, dayIntent(context, id, -1));
        views.setOnClickPendingIntent(R.id.day_widget_next, dayIntent(context, id, 1));

        Intent service = new Intent(context, DayWidgetService.class);
        service.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        service.setData(Uri.parse(service.toUri(Intent.URI_INTENT_SCHEME)));
        views.setRemoteAdapter(R.id.day_widget_list, service);

        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        // the date: back to today, or into the app when already on today
        views.setOnClickPendingIntent(R.id.day_widget_header, offset == 0 ? pi : dayIntent(context, id, 0));
        // rows fill in nothing, so the template can stay immutable
        views.setPendingIntentTemplate(R.id.day_widget_list,
            PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));

        // open an hour before now (today) or just before the day's first item
        DayWidgetRenderer.Timeline t = DayWidgetService.timeline(context, manager, id);
        views.setScrollPosition(R.id.day_widget_list, t.openSlice());

        manager.updateAppWidget(id, views);
        manager.notifyAppWidgetViewDataChanged(id, R.id.day_widget_list);
    }
}
