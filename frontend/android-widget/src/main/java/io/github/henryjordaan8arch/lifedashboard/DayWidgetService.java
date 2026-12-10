package io.github.henryjordaan8arch.lifedashboard;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.util.Calendar;

/** Feeds the widget's scrolling list: the day's timeline, half an hour per row. */
public class DayWidgetService extends RemoteViewsService {
    static DayWidgetRenderer.Timeline timeline(Context context, AppWidgetManager manager, int id) {
        String json = DayWidget.data(context);
        float[] sz = DayWidget.size(context, manager, id);
        return DayWidgetRenderer.renderTimeline(json, (int) sz[0] + Math.round(84 * sz[1]), sz[1], DayWidget.dark(context, json),
            Calendar.getInstance(), DayWidget.shownDay(context, id));
    }

    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        return new Factory(getApplicationContext(), id);
    }

    private static final class Factory implements RemoteViewsFactory {
        private final Context context;
        private final int id;
        private DayWidgetRenderer.Timeline timeline;
        private float scale = 1;

        Factory(Context context, int id) {
            this.context = context;
            this.id = id;
        }

        @Override public void onCreate() {}

        @Override
        public void onDataSetChanged() {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            scale = DayWidget.size(context, manager, id)[1];
            timeline = timeline(context, manager, id);
        }

        @Override public void onDestroy() { timeline = null; }

        @Override public int getCount() { return timeline == null ? 0 : timeline.sliceCount(); }

        @Override
        public RemoteViews getViewAt(int position) {
            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.day_widget_row);
            if (timeline != null && position < timeline.sliceCount()) {
                Bitmap slice = timeline.slice(position);
                slice.setDensity(Math.round(160 * scale));
                row.setImageViewBitmap(R.id.day_widget_row_image, slice);
            }
            row.setOnClickFillInIntent(R.id.day_widget_row_image, new Intent());
            return row;
        }

        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 1; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return true; }
    }
}
