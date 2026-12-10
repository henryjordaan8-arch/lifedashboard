package io.github.henryjordaan8arch.lifedashboard;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.text.TextPaint;
import android.text.TextUtils;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Draws the widget: a header (date, readiness, free time) and the day as blocks, like the
 * app's Home schedule in Blocks view. The data comes from src/mobile/widget.ts; colours
 * match styles.css (light and dark).
 */
public final class DayWidgetRenderer {
    private DayWidgetRenderer() {}

    private static final class Palette {
        int surface, surface2, ink, ink2, muted, line, good, warn, bad;
        final Map<String, Integer> keys = new HashMap<>();
    }

    private static Palette palette(boolean dark) {
        Palette p = new Palette();
        if (dark) {
            p.surface = 0xFF16161A; p.surface2 = 0xFF1E1E23; p.ink = 0xFFF5F5F3; p.ink2 = 0xFFC3C2B7; p.muted = 0xFF8A8983;
            p.good = 0xFF0CA30C; p.warn = 0xFFFAB219; p.bad = 0xFFE66767;
            put(p, "sport-run", 0xFF3987E5, "sport-ride", 0xFFD95926, "sport-swim", 0xFF199E70, "sport-strength", 0xFF5B4BC4,
                "sport-other", 0xFF898781, "cat-training", 0xFF3987E5, "cat-work", 0xFFD95926, "cat-study", 0xFF199E70,
                "cat-reading", 0xFFC98500, "cat-personal", 0xFFD55181, "cat-other", 0xFF898781);
        } else {
            p.surface = 0xFFFCFCFB; p.surface2 = 0xFFF4F3EF; p.ink = 0xFF0B0B0B; p.ink2 = 0xFF52514E; p.muted = 0xFF898781;
            p.good = 0xFF006300; p.warn = 0xFFB77800; p.bad = 0xFFD03B3B;
            put(p, "sport-run", 0xFF2A78D6, "sport-ride", 0xFFEB6834, "sport-swim", 0xFF1BAF7A, "sport-strength", 0xFF4A3AA7,
                "sport-other", 0xFF898781, "cat-training", 0xFF2A78D6, "cat-work", 0xFFEB6834, "cat-study", 0xFF1BAF7A,
                "cat-reading", 0xFFEDA100, "cat-personal", 0xFFE87BA4, "cat-other", 0xFF898781);
        }
        p.line = withAlpha(p.ink, 0.09f);
        return p;
    }

    private static void put(Palette p, Object... kv) {
        for (int i = 0; i < kv.length; i += 2) p.keys.put((String) kv[i], (Integer) kv[i + 1]);
    }

    private static int withAlpha(int c, float a) {
        return (Math.round(a * 255) << 24) | (c & 0x00FFFFFF);
    }

    /** c laid over the surface at strength a, as an opaque colour (like color-mix in the CSS). */
    private static int mix(int c, int over, float a) {
        int r = Math.round(Color.red(c) * a + Color.red(over) * (1 - a));
        int g = Math.round(Color.green(c) * a + Color.green(over) * (1 - a));
        int b = Math.round(Color.blue(c) * a + Color.blue(over) * (1 - a));
        return Color.rgb(r, g, b);
    }

    /** The app's appearance setting wins; "system" follows the phone. */
    public static boolean isDark(String json, boolean systemDark) {
        try {
            String t = new JSONObject(json).optString("theme", "system");
            if (t.equals("dark")) return true;
            if (t.equals("light")) return false;
        } catch (Exception ignored) {
            // no data yet
        }
        return systemDark;
    }

    private static String hm(int m) {
        return String.format(Locale.ROOT, "%02d:%02d", m / 60, m % 60);
    }

    private static String len(int m) {
        if (m < 60) return m + "m";
        return (m / 60) + "h" + (m % 60 != 0 ? " " + (m % 60) + "m" : "");
    }

    public static Bitmap render(String json, int w, int h, float d, boolean dark, Calendar now) {
        Bitmap bmp = Bitmap.createBitmap(Math.max(1, w), Math.max(1, h), Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        Palette p = palette(dark);
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setColor(p.surface);
        c.drawRoundRect(new RectF(0, 0, w, h), 22 * d, 22 * d, fill);

        float pad = 14 * d;
        TextPaint title = text(p.ink, 16 * d, true);
        TextPaint small = text(p.muted, 12 * d, false);

        String today = String.format(Locale.ROOT, "%04d-%02d-%02d",
            now.get(Calendar.YEAR), now.get(Calendar.MONTH) + 1, now.get(Calendar.DAY_OF_MONTH));
        JSONObject data = null, day = null;
        try {
            data = new JSONObject(json);
            JSONArray days = data.getJSONArray("days");
            for (int i = 0; i < days.length(); i++) {
                if (days.getJSONObject(i).getString("date").equals(today)) day = days.getJSONObject(i);
            }
        } catch (Exception ignored) {
            // no data yet, or not for today
        }

        // header: the date, and readiness on the right
        String date = now.getDisplayName(Calendar.DAY_OF_WEEK, Calendar.LONG, Locale.getDefault()) + ", "
            + now.get(Calendar.DAY_OF_MONTH) + " " + now.getDisplayName(Calendar.MONTH, Calendar.SHORT, Locale.getDefault());
        float y = pad + 16 * d;
        float right = w - pad;
        JSONObject ready = data == null ? null : data.optJSONObject("readiness");
        if (ready != null) {
            String band = ready.optString("band");
            int bc = band.equals("high") || band.equals("good") ? p.good : band.equals("low") ? p.warn : p.bad;
            TextPaint rp = text(bc, 13 * d, true);
            String rv = "Readiness " + ready.optInt("value");
            // narrow widget: just the number, so the date keeps its room
            if (title.measureText(date) + rp.measureText(rv) + 34 * d > w - 2 * pad) rv = String.valueOf(ready.optInt("value"));
            float rw = rp.measureText(rv) + 18 * d;
            fill.setColor(mix(bc, p.surface, 0.12f));
            c.drawRoundRect(new RectF(right - rw, y - 15 * d, right, y + 5 * d), 10 * d, 10 * d, fill);
            c.drawText(rv, right - rw + 9 * d, y, rp);
            right -= rw + 8 * d;
        }
        c.drawText(TextUtils.ellipsize(date, title, right - pad, TextUtils.TruncateAt.END).toString(), pad, y, title);

        int nowMin = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
        if (day == null) {
            y += 22 * d;
            c.drawText("Open Life Dashboard to load today.", pad, y, small);
            return bmp;
        }

        JSONArray items = day.optJSONArray("items");
        JSONArray free = day.optJSONArray("free");
        JSONArray allDay = day.optJSONArray("allDay");
        if (items == null) items = new JSONArray();
        if (free == null) free = new JSONArray();

        // second line: free time left today, then any all-day events
        int freeLeft = 0;
        for (int i = 0; i < free.length(); i++) {
            JSONObject f = free.optJSONObject(i);
            freeLeft += Math.max(0, f.optInt("e") - Math.max(f.optInt("s"), nowMin));
        }
        StringBuilder sub = new StringBuilder(freeLeft >= 30 ? len(freeLeft) + " free from now" : "No free time left");
        if (allDay != null) for (int i = 0; i < allDay.length(); i++) sub.append(" · ").append(allDay.optString(i));
        y += 19 * d;
        c.drawText(TextUtils.ellipsize(sub.toString(), small, w - 2 * pad, TextUtils.TruncateAt.END).toString(), pad, y, small);

        // the timeline: as much of the day as fits at a readable scale, starting an hour before now
        float top = y + 16 * d, bottom = h - pad - 6 * d;
        float labelW = 26 * d, x0 = pad + labelW, x1 = w - pad;
        int from = day.optInt("from", 300), to = day.optInt("to", 1260);
        for (int i = 0; i < items.length(); i++) {
            from = Math.min(from, items.optJSONObject(i).optInt("s"));
            to = Math.max(to, items.optJSONObject(i).optInt("e"));
        }
        float minPerPx = 1f / (24 * d / 60f); // at least 24dp per hour
        int visible = (int) Math.min(to - from, (bottom - top) * minPerPx);
        int start = Math.max(from, Math.min(to - visible, (nowMin / 60) * 60 - 60));
        int end = start + visible;
        // begin on a whole hour, so nothing is cut off at the top
        start = (start / 60) * 60;
        float scale = (bottom - top) / Math.max(1, end - start);

        c.save();
        c.clipRect(pad, top - 7 * d, x1, bottom + 6 * d);

        Paint linePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        linePaint.setColor(p.line);
        linePaint.setStrokeWidth(Math.max(1, d));
        TextPaint hourText = text(p.muted, 10 * d, false);
        for (int hr = (start + 59) / 60; hr * 60 <= end; hr++) {
            float yy = top + (hr * 60 - start) * scale;
            c.drawLine(x0 - 4 * d, yy, x1, yy, linePaint);
            c.drawText(String.format(Locale.ROOT, "%02d", hr), pad, yy + 3.5f * d, hourText);
        }

        // long routine blocks (work) as a band behind everything
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (!it.optBoolean("bg")) continue;
            int col = p.keys.getOrDefault(it.optString("c"), p.muted);
            RectF r = new RectF(x0, top + (it.optInt("s") - start) * scale, x1, top + (it.optInt("e") - start) * scale);
            fill.setColor(mix(col, p.surface, 0.07f));
            c.drawRoundRect(r, 9 * d, 9 * d, fill);
            fill.setColor(mix(col, p.surface, 0.6f));
            c.drawRect(r.left, r.top + 3 * d, r.left + 3 * d, r.bottom - 3 * d, fill);
            TextPaint lp = text(p.ink2, 11 * d, true);
            float ly = Math.max(r.top, top) + 13 * d;
            if (ly < r.bottom - 2 * d)
                c.drawText(it.optString("t") + " · " + hm(it.optInt("s")) + "–" + hm(it.optInt("e")), r.left + 9 * d, ly, lp);
        }

        // free slots: dashed outlines
        Paint dash = new Paint(Paint.ANTI_ALIAS_FLAG);
        dash.setStyle(Paint.Style.STROKE);
        dash.setStrokeWidth(1.3f * d);
        dash.setPathEffect(new DashPathEffect(new float[] {4 * d, 3 * d}, 0));
        for (int i = 0; i < free.length(); i++) {
            JSONObject f = free.optJSONObject(i);
            float a = f.optInt("e") <= nowMin ? 0.35f : 1f;
            RectF r = new RectF(x0, top + (f.optInt("s") - start) * scale + 2 * d, x1, top + (f.optInt("e") - start) * scale - 2 * d);
            if (r.height() < 4 * d) continue;
            dash.setColor(withAlpha(p.good, 0.55f * a));
            c.drawRoundRect(r, 9 * d, 9 * d, dash);
            if (r.height() >= 16 * d) {
                TextPaint fp = text(withAlpha(p.good, a), 11.5f * d, true);
                String s = "Free · " + len(f.optInt("e") - f.optInt("s"));
                c.drawText(s, r.centerX() - fp.measureText(s) / 2, r.centerY() + 4 * d, fp);
            }
        }

        // the blocks themselves, side by side where they overlap
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it.optBoolean("bg")) continue;
            int col = p.keys.getOrDefault(it.optString("c"), p.muted);
            int s = it.optInt("s"), e = it.optInt("e"), lane = it.optInt("lane"), of = Math.max(1, it.optInt("of", 1));
            boolean done = it.optBoolean("done"), past = !done && e <= nowMin;
            float laneW = (x1 - x0) / of;
            RectF r = new RectF(x0 + laneW * lane, top + (s - start) * scale + 1 * d, x0 + laneW * (lane + 1) - 3 * d,
                top + (s - start) * scale + Math.max(15 * d, (e - s) * scale - 2 * d));
            int bgCol = mix(col, p.surface, done ? 0.3f : 0.17f);
            fill.setColor(past ? mix(bgCol, p.surface, 0.55f) : bgCol);
            c.drawRoundRect(r, 8 * d, 8 * d, fill);
            fill.setColor(past ? mix(col, p.surface, 0.5f) : col);
            c.drawRoundRect(new RectF(r.left, r.top, r.left + 3 * d, r.bottom), 1.5f * d, 1.5f * d, fill);

            float textRight = r.right - 6 * d - (done ? 18 * d : 0);
            TextPaint tp = text(past ? p.muted : p.ink, 12 * d, true);
            boolean tall = r.height() >= 32 * d;
            float ty = tall ? r.top + 14 * d : r.centerY() + 4.2f * d;
            String t = TextUtils.ellipsize(it.optString("t"), tp, Math.max(0, textRight - r.left - 9 * d), TextUtils.TruncateAt.END).toString();
            c.drawText(t, r.left + 9 * d, ty, tp);
            if (tall) c.drawText(hm(s) + "–" + hm(e), r.left + 9 * d, ty + 14 * d, text(p.ink2, 10.5f * d, false));
            if (done) drawTick(c, p, r.right - 11 * d, r.top + (tall ? 11 * d : r.height() / 2), d);
        }

        // now
        if (nowMin >= start && nowMin <= end) {
            float ny = top + (nowMin - start) * scale;
            Paint np = new Paint(Paint.ANTI_ALIAS_FLAG);
            np.setColor(p.bad);
            np.setStrokeWidth(2 * d);
            c.drawLine(x0 - 4 * d, ny, x1, ny, np);
            c.drawCircle(x0 - 4 * d, ny, 4 * d, np);
        }
        c.restore();
        return bmp;
    }

    private static void drawTick(Canvas c, Palette p, float cx, float cy, float d) {
        Paint g = new Paint(Paint.ANTI_ALIAS_FLAG);
        g.setColor(p.good);
        c.drawCircle(cx, cy, 7 * d, g);
        Paint w = new Paint(Paint.ANTI_ALIAS_FLAG);
        w.setColor(Color.WHITE);
        w.setStyle(Paint.Style.STROKE);
        w.setStrokeWidth(1.8f * d);
        w.setStrokeCap(Paint.Cap.ROUND);
        w.setStrokeJoin(Paint.Join.ROUND);
        Path path = new Path();
        path.moveTo(cx - 3.2f * d, cy + 0.2f * d);
        path.lineTo(cx - 0.8f * d, cy + 2.6f * d);
        path.lineTo(cx + 3.4f * d, cy - 2.4f * d);
        c.drawPath(path, w);
    }

    private static TextPaint text(int color, float size, boolean bold) {
        TextPaint t = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        t.setColor(color);
        t.setTextSize(size);
        t.setTypeface(Typeface.create(Typeface.SANS_SERIF, bold ? Typeface.BOLD : Typeface.NORMAL));
        return t;
    }
}
