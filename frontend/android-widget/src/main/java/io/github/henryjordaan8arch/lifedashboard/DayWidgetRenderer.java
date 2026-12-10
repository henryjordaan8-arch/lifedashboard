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
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Draws the widget from what src/mobile/widget.ts saved: a fixed header (date, readiness,
 * free time) and the whole day as blocks at the app's scale, which the widget scrolls through
 * in slices. Colours match styles.css (light and dark).
 */
public final class DayWidgetRenderer {
    private DayWidgetRenderer() {}

    /** dp per hour on the timeline: roomy enough for a title and its times. */
    static final float DP_PER_HOUR = 56f;
    /** minutes per slice the widget's list scrolls through. */
    static final int SLICE_MIN = 30;

    private static final class Palette {
        int surface, ink, ink2, muted, line, good, warn, bad;
        final Map<String, Integer> keys = new HashMap<>();
    }

    private static Palette palette(boolean dark) {
        Palette p = new Palette();
        if (dark) {
            p.surface = 0xFF16161A; p.ink = 0xFFF5F5F3; p.ink2 = 0xFFC3C2B7; p.muted = 0xFF8A8983;
            p.good = 0xFF0CA30C; p.warn = 0xFFFAB219; p.bad = 0xFFE66767;
            put(p, "sport-run", 0xFF3987E5, "sport-ride", 0xFFD95926, "sport-swim", 0xFF199E70, "sport-strength", 0xFF5B4BC4,
                "sport-other", 0xFF898781, "cat-training", 0xFF3987E5, "cat-work", 0xFFD95926, "cat-study", 0xFF199E70,
                "cat-reading", 0xFFC98500, "cat-personal", 0xFFD55181, "cat-other", 0xFF898781);
        } else {
            p.surface = 0xFFFCFCFB; p.ink = 0xFF0B0B0B; p.ink2 = 0xFF52514E; p.muted = 0xFF898781;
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

    /** c laid over `over` at strength a, as an opaque colour (like color-mix in the CSS). */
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

    static int surface(boolean dark) {
        return palette(dark).surface;
    }

    private static String hm(int m) {
        return String.format(Locale.ROOT, "%02d:%02d", (m / 60) % 24, m % 60);
    }

    private static String len(int m) {
        if (m < 60) return m + "m";
        return (m / 60) + "h" + (m % 60 != 0 ? " " + (m % 60) + "m" : "");
    }

    private static int nowMinutes(Calendar now) {
        return now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE);
    }

    static String iso(Calendar c) {
        return String.format(Locale.ROOT, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }

    private static boolean sameDay(Calendar a, Calendar b) {
        return iso(a).equals(iso(b));
    }

    /** "Today", "Tomorrow", "Yesterday", or null for other days. */
    private static String relative(Calendar day, Calendar now) {
        Calendar t = (Calendar) now.clone();
        if (sameDay(day, t)) return "Today";
        t.add(Calendar.DAY_OF_MONTH, 1);
        if (sameDay(day, t)) return "Tomorrow";
        t.add(Calendar.DAY_OF_MONTH, -2);
        if (sameDay(day, t)) return "Yesterday";
        return null;
    }

    private static JSONObject dayData(String json, Calendar day) {
        String date = iso(day);
        try {
            JSONArray days = new JSONObject(json).getJSONArray("days");
            for (int i = 0; i < days.length(); i++) if (days.getJSONObject(i).getString("date").equals(date)) return days.getJSONObject(i);
        } catch (Exception ignored) {
            // no data yet
        }
        return null;
    }

    // ---------------------------------------------------------------- header

    /** Height of the fixed header, in dp. */
    static final float HEADER_DP = 62f;

    public static Bitmap renderHeader(String json, int w, float d, boolean dark, Calendar now, Calendar shown) {
        int h = Math.round(HEADER_DP * d);
        Bitmap bmp = Bitmap.createBitmap(Math.max(1, w), h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        Palette p = palette(dark);
        c.drawColor(p.surface);
        float pad = 14 * d;
        TextPaint title = text(p.ink, 16 * d, true);
        TextPaint small = text(p.muted, 12 * d, false);

        String date = shown.getDisplayName(Calendar.DAY_OF_WEEK, Calendar.LONG, Locale.getDefault()) + ", "
            + shown.get(Calendar.DAY_OF_MONTH) + " " + shown.getDisplayName(Calendar.MONTH, Calendar.SHORT, Locale.getDefault());
        boolean isToday = sameDay(shown, now);
        String rel = relative(shown, now);
        float y = pad + 14 * d;
        float right = w - pad;
        JSONObject ready = null;
        try {
            ready = new JSONObject(json).optJSONObject("readiness");
        } catch (Exception ignored) {
            // no data yet
        }
        if (ready != null && isToday) {
            String band = ready.optString("band");
            int bc = band.equals("high") || band.equals("good") ? p.good : band.equals("low") ? p.warn : p.bad;
            TextPaint rp = text(bc, 13 * d, true);
            String rv = "Readiness " + ready.optInt("value");
            if (title.measureText(date) + rp.measureText(rv) + 34 * d > w - 2 * pad) rv = String.valueOf(ready.optInt("value"));
            float rw = rp.measureText(rv) + 18 * d;
            Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
            fill.setColor(mix(bc, p.surface, 0.12f));
            c.drawRoundRect(new RectF(right - rw, y - 15 * d, right, y + 5 * d), 10 * d, 10 * d, fill);
            c.drawText(rv, right - rw + 9 * d, y, rp);
            right -= rw + 8 * d;
        }
        c.drawText(TextUtils.ellipsize(date, title, right - pad, TextUtils.TruncateAt.END).toString(), pad, y, title);

        JSONObject day = dayData(json, shown);
        String sub;
        if (day == null) {
            sub = (rel != null && !isToday ? rel + " · " : "") + "Open Life Dashboard to load " + (isToday ? "today" : "this day");
        } else {
            // today: free time still ahead; other days: all of it
            int nowMin = isToday ? nowMinutes(now) : sameOrBefore(shown, now) ? 24 * 60 : 0, freeLeft = 0;
            JSONArray free = day.optJSONArray("free");
            if (free != null) for (int i = 0; i < free.length(); i++) {
                JSONObject f = free.optJSONObject(i);
                freeLeft += Math.max(0, f.optInt("e") - Math.max(f.optInt("s"), nowMin));
            }
            StringBuilder sb = new StringBuilder();
            if (rel != null && !isToday) sb.append(rel).append(" · ");
            if (isToday) sb.append(freeLeft >= 30 ? len(freeLeft) + " free from now" : "No free time left");
            else sb.append(freeLeft >= 30 ? len(freeLeft) + " free" : "No free time");
            JSONArray allDay = day.optJSONArray("allDay");
            if (allDay != null) for (int i = 0; i < allDay.length(); i++) sb.append(" · ").append(allDay.optString(i));
            sub = sb.toString();
        }
        c.drawText(TextUtils.ellipsize(sub, small, w - 2 * pad, TextUtils.TruncateAt.END).toString(), pad, y + 19 * d, small);
        return bmp;
    }

    // ---------------------------------------------------------------- timeline

    /** The whole day drawn once; the widget shows it slice by slice. */
    public static final class Timeline {
        public final Bitmap bitmap;
        /** minute of the day at the bitmap's top (a whole hour). */
        public final int startMin;
        public final float pxPerMin;
        /** extra space above startMin, so the first hour label isn't cut off. */
        public final float topPad;

        /** minute to open on: an hour before now today, else just before the first item. */
        public final int openAt;

        Timeline(Bitmap bitmap, int startMin, float pxPerMin, float topPad, int openAt) {
            this.openAt = openAt;
            this.bitmap = bitmap;
            this.startMin = startMin;
            this.pxPerMin = pxPerMin;
            this.topPad = topPad;
        }

        public int sliceCount() {
            return (int) Math.ceil(bitmap.getHeight() / (SLICE_MIN * pxPerMin));
        }

        public Bitmap slice(int i) {
            int sliceH = Math.round(SLICE_MIN * pxPerMin);
            int y0 = Math.round(i * SLICE_MIN * pxPerMin);
            int hgt = Math.max(1, Math.min(sliceH, bitmap.getHeight() - y0));
            return Bitmap.createBitmap(bitmap, 0, Math.min(y0, bitmap.getHeight() - 1), bitmap.getWidth(), hgt);
        }

        public int openSlice() {
            return sliceFor(openAt);
        }

        public int sliceFor(int minute) {
            float y = topPad + (minute - startMin) * pxPerMin;
            return Math.max(0, Math.min(sliceCount() - 1, (int) (y / (SLICE_MIN * pxPerMin))));
        }
    }

    public static Timeline renderTimeline(String json, int w, float d, boolean dark, Calendar now, Calendar shown) {
        Palette p = palette(dark);
        JSONObject day = dayData(json, shown);
        boolean isToday = sameDay(shown, now);
        JSONArray items = day == null ? new JSONArray() : day.optJSONArray("items");
        JSONArray free = day == null ? new JSONArray() : day.optJSONArray("free");
        if (items == null) items = new JSONArray();
        if (free == null) free = new JSONArray();
        int from = day == null ? 300 : day.optInt("from", 300), to = day == null ? 1260 : day.optInt("to", 1260);
        for (int i = 0; i < items.length(); i++) {
            from = Math.min(from, items.optJSONObject(i).optInt("s"));
            to = Math.max(to, items.optJSONObject(i).optInt("e"));
        }
        int start = (from / 60) * 60, end = ((to + 59) / 60) * 60;
        float ppm = DP_PER_HOUR * d / 60f;
        float topPad = 8 * d;
        int h = Math.round(topPad + (end - start) * ppm + 10 * d);
        Bitmap bmp = Bitmap.createBitmap(Math.max(1, w), h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        c.drawColor(p.surface);

        float pad = 14 * d, labelW = 28 * d, x0 = pad + labelW, x1 = w - pad;
        // past days count as all done, future ones as all ahead
        int nowMin = isToday ? nowMinutes(now) : sameOrBefore(shown, now) ? 24 * 60 : -1;
        java.util.function.IntFunction<Float> Y = m -> topPad + (m - start) * ppm;

        Paint linePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        linePaint.setColor(p.line);
        linePaint.setStrokeWidth(Math.max(1, d));
        TextPaint hourText = text(p.muted, 10.5f * d, false);
        for (int hr = start / 60; hr * 60 <= end; hr++) {
            float yy = Y.apply(hr * 60);
            c.drawLine(x0 - 4 * d, yy, x1, yy, linePaint);
            c.drawText(String.format(Locale.ROOT, "%02d", hr % 24), pad, yy + 4 * d, hourText);
        }
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);

        // foreground blocks first in a list, so the background band's label can avoid them
        List<int[]> fgSpans = new ArrayList<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (!it.optBoolean("bg")) fgSpans.add(new int[] {it.optInt("s"), it.optInt("e")});
        }

        // long routine blocks (work): a band behind everything, its label in the first clear spot
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (!it.optBoolean("bg")) continue;
            int col = p.keys.getOrDefault(it.optString("c"), p.muted);
            int s = it.optInt("s"), e = it.optInt("e");
            RectF r = new RectF(x0, Y.apply(s), x1, Y.apply(e));
            fill.setColor(mix(col, p.surface, 0.07f));
            c.drawRoundRect(r, 9 * d, 9 * d, fill);
            fill.setColor(mix(col, p.surface, 0.6f));
            c.drawRect(r.left, r.top + 3 * d, r.left + 3 * d, r.bottom - 3 * d, fill);
            int labelAt = s;
            int labelMin = Math.round(20 * d / ppm);
            for (boolean moved = true; moved; ) {
                moved = false;
                for (int[] f : fgSpans) {
                    if (f[0] < labelAt + labelMin && f[1] > labelAt) {
                        labelAt = f[1];
                        moved = true;
                    }
                }
            }
            if (labelAt + labelMin <= e) {
                TextPaint lp = text(p.ink2, 11.5f * d, true);
                c.drawText(it.optString("t") + " · " + hm(s) + "–" + hm(e), r.left + 10 * d, Y.apply(labelAt) + 15 * d, lp);
            }
        }

        // free slots: dashed outlines
        Paint dash = new Paint(Paint.ANTI_ALIAS_FLAG);
        dash.setStyle(Paint.Style.STROKE);
        dash.setStrokeWidth(1.3f * d);
        dash.setPathEffect(new DashPathEffect(new float[] {4 * d, 3 * d}, 0));
        for (int i = 0; i < free.length(); i++) {
            JSONObject f = free.optJSONObject(i);
            float a = f.optInt("e") <= nowMin ? 0.35f : 1f;
            RectF r = new RectF(x0, Y.apply(f.optInt("s")) + 2 * d, x1, Y.apply(f.optInt("e")) - 2 * d);
            if (r.height() < 4 * d) continue;
            dash.setColor(withAlpha(p.good, 0.55f * a));
            c.drawRoundRect(r, 9 * d, 9 * d, dash);
            if (r.height() >= 16 * d) {
                TextPaint fp = text(withAlpha(p.good, a), 12 * d, true);
                String s = "Free · " + len(f.optInt("e") - f.optInt("s"));
                c.drawText(s, r.centerX() - fp.measureText(s) / 2, r.centerY() + 4 * d, fp);
            }
        }

        // the blocks, side by side where they overlap
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (it.optBoolean("bg")) continue;
            int col = p.keys.getOrDefault(it.optString("c"), p.muted);
            int s = it.optInt("s"), e = it.optInt("e"), lane = it.optInt("lane"), of = Math.max(1, it.optInt("of", 1));
            boolean done = it.optBoolean("done"), past = !done && e <= nowMin;
            float laneW = (x1 - x0) / of;
            RectF r = new RectF(x0 + laneW * lane, Y.apply(s) + 1 * d, x0 + laneW * (lane + 1) - 3 * d,
                Y.apply(s) + Math.max(20 * d, (e - s) * ppm - 2 * d));
            int bgCol = mix(col, p.surface, done ? 0.3f : 0.17f);
            fill.setColor(past ? mix(bgCol, p.surface, 0.55f) : bgCol);
            c.drawRoundRect(r, 8 * d, 8 * d, fill);
            fill.setColor(past ? mix(col, p.surface, 0.5f) : col);
            c.drawRoundRect(new RectF(r.left, r.top, r.left + 3 * d, r.bottom), 1.5f * d, 1.5f * d, fill);

            c.save();
            c.clipRect(r.left, r.top, r.right - 4 * d, r.bottom); // a long title never spills out of its block
            float textRight = r.right - 6 * d - (done ? 20 * d : 0);
            TextPaint tp = text(past ? p.muted : p.ink, 13 * d, true);
            boolean tall = r.height() >= 36 * d;
            float ty = tall ? r.top + 16 * d : r.centerY() + 4.5f * d;
            String t = TextUtils.ellipsize(it.optString("t"), tp, Math.max(0, textRight - r.left - 10 * d), TextUtils.TruncateAt.END).toString();
            c.drawText(t, r.left + 10 * d, ty, tp);
            if (tall) c.drawText(hm(s) + "–" + hm(e), r.left + 10 * d, ty + 15 * d, text(past ? p.muted : p.ink2, 11 * d, false));
            c.restore();
            if (done) drawTick(c, p, r.right - 12 * d, r.top + (tall ? 12 * d : r.height() / 2), d);
        }

        // now
        if (day != null && isToday && nowMin >= start && nowMin <= end) {
            float ny = Y.apply(nowMin);
            Paint np = new Paint(Paint.ANTI_ALIAS_FLAG);
            np.setColor(p.bad);
            np.setStrokeWidth(2 * d);
            c.drawLine(x0 - 4 * d, ny, x1, ny, np);
            c.drawCircle(x0 - 4 * d, ny, 4 * d, np);
        }
        int first = -1;
        for (int i = 0; i < items.length(); i++) {
            JSONObject it = items.optJSONObject(i);
            if (!it.optBoolean("bg") && (first < 0 || it.optInt("s") < first)) first = it.optInt("s");
        }
        return new Timeline(bmp, start, ppm, topPad, isToday ? nowMinutes(now) - 60 : first >= 0 ? first - 30 : 7 * 60);
    }

    private static boolean sameOrBefore(Calendar a, Calendar b) {
        return iso(a).compareTo(iso(b)) <= 0;
    }

    private static void drawTick(Canvas c, Palette p, float cx, float cy, float d) {
        Paint g = new Paint(Paint.ANTI_ALIAS_FLAG);
        g.setColor(p.good);
        c.drawCircle(cx, cy, 8 * d, g);
        Paint w = new Paint(Paint.ANTI_ALIAS_FLAG);
        w.setColor(Color.WHITE);
        w.setStyle(Paint.Style.STROKE);
        w.setStrokeWidth(1.9f * d);
        w.setStrokeCap(Paint.Cap.ROUND);
        w.setStrokeJoin(Paint.Join.ROUND);
        Path path = new Path();
        path.moveTo(cx - 3.6f * d, cy + 0.2f * d);
        path.lineTo(cx - 0.9f * d, cy + 2.9f * d);
        path.lineTo(cx + 3.8f * d, cy - 2.7f * d);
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
