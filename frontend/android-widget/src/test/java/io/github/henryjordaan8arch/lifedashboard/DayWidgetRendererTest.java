package io.github.henryjordaan8arch.lifedashboard;

import static org.junit.Assert.assertEquals;

import android.graphics.Bitmap;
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

/** Renders the widget from sample data to PNGs (build/widget-preview), so a change can be looked at before release. */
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

    @Test
    public void rendersPreviews() throws Exception {
        Calendar now = Calendar.getInstance();
        now.set(2026, Calendar.DECEMBER, 10, 11, 20, 0);
        float d = 2.75f;
        String json = sample();
        Bitmap light = DayWidgetRenderer.render(json, Math.round(340 * d), Math.round(400 * d), d, false, now);
        Bitmap dark = DayWidgetRenderer.render(json, Math.round(340 * d), Math.round(400 * d), d, true, now);
        Bitmap small = DayWidgetRenderer.render(json, Math.round(250 * d), Math.round(250 * d), d, false, now);
        Bitmap empty = DayWidgetRenderer.render(null, Math.round(340 * d), Math.round(200 * d), d, false, now);
        assertEquals(Math.round(340 * d), light.getWidth());
        save(light, "widget-light.png");
        save(dark, "widget-dark.png");
        save(small, "widget-small.png");
        save(empty, "widget-no-data.png");
    }
}
