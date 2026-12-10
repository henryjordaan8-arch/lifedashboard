package io.github.henryjordaan8arch.lifedashboard;

import static org.junit.Assert.assertTrue;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.Scanner;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

/**
 * Renders the widget from sample data to PNGs (build/widget-preview) so a change can be looked
 * at before release: what the widget shows when it opens (header + the list scrolled to an hour
 * before now), and the whole scrollable day.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class DayWidgetRendererTest {
    private static String sample() {
        InputStream in = DayWidgetRendererTest.class.getClassLoader().getResourceAsStream("widget-sample.json");
        try (Scanner s = new Scanner(in, StandardCharsets.UTF_8.name()).useDelimiter("\\A")) {
            return s.next();
        }
    }

    private static void save(Bitmap bmp, String name) throws Exception {
        File dir = new File("build/widget-preview");
        dir.mkdirs();
        try (FileOutputStream out = new FileOutputStream(new File(dir, name))) {
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
        }
    }

    /** The widget as placed: rounded card, header, then slices from the opening scroll position. */
    private static Bitmap opened(String json, int wDp, int hDp, float d, boolean dark, Calendar now, Calendar shown) {
        int w = Math.round(wDp * d), h = Math.round(hDp * d);
        Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        Paint bg = new Paint(Paint.ANTI_ALIAS_FLAG);
        bg.setColor(DayWidgetRenderer.surface(dark));
        c.drawRoundRect(new RectF(0, 0, w, h), 22 * d, 22 * d, bg);
        c.save();
        c.clipRect(0, 0, w, h - 10 * d);
        Bitmap header = DayWidgetRenderer.renderHeader(json, w - Math.round(84 * d), d, dark, now, shown);
        c.drawBitmap(header, 0, 0, null);
        // the ‹ › buttons, roughly as the layout places them
        Paint btn = new Paint(Paint.ANTI_ALIAS_FLAG);
        btn.setColor(dark ? 0xFF1E1E23 : 0xFFF4F3EF);
        Paint arrow = new Paint(Paint.ANTI_ALIAS_FLAG);
        arrow.setColor(dark ? 0xFFF5F5F3 : 0xFF0B0B0B);
        arrow.setTextSize(22 * d);
        arrow.setTextAlign(Paint.Align.CENTER);
        float cy = header.getHeight() / 2f;
        String[] arrows = {"‹", "›"};
        for (int k = 0; k < 2; k++) {
            float cx = w - 10 * d - 17 * d - (1 - k) * 40 * d;
            c.drawCircle(cx, cy, 17 * d, btn);
            c.drawText(arrows[k], cx, cy + 7 * d, arrow);
        }
        DayWidgetRenderer.Timeline t = DayWidgetRenderer.renderTimeline(json, w, d, dark, now, shown);
        float y = header.getHeight();
        for (int i = t.openSlice(); i < t.sliceCount() && y < h; i++) {
            Bitmap s = t.slice(i);
            c.drawBitmap(s, 0, y, null);
            y += s.getHeight();
        }
        c.restore();
        return out;
    }

    @Test
    public void rendersPreviews() throws Exception {
        Calendar now = Calendar.getInstance();
        now.set(2026, Calendar.DECEMBER, 10, 12, 1, 0);
        float d = 2.75f;
        String json = sample();
        Calendar tomorrow = (Calendar) now.clone();
        tomorrow.add(Calendar.DAY_OF_MONTH, 1);
        Calendar later = (Calendar) now.clone();
        later.add(Calendar.DAY_OF_MONTH, 3);
        save(opened(json, 330, 400, d, false, now, now), "widget-light.png");
        save(opened(json, 330, 400, d, true, now, now), "widget-dark.png");
        save(opened(json, 330, 400, d, true, now, tomorrow), "widget-tomorrow-dark.png");
        save(opened(json, 250, 260, d, false, now, now), "widget-small.png");
        save(opened(json, 330, 200, d, false, now, later), "widget-no-data.png");
        DayWidgetRenderer.Timeline full = DayWidgetRenderer.renderTimeline(json, Math.round(330 * d), d, true, now, now);
        save(full.bitmap, "widget-whole-day-dark.png");
        assertTrue(full.sliceCount() > 20);
    }
}
