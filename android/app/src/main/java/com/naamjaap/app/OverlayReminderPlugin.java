package com.naamjaap.app;

import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;

import java.io.File;
import java.io.FileOutputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewInfo;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

@CapacitorPlugin(name = "OverlayReminder")
public class OverlayReminderPlugin extends Plugin {
    private static final String TAG = "OverlayReminderPlugin";

    @PluginMethod
    public void checkPermission(PluginCall call) {
        boolean hasOverlayPermission = true;
        boolean hasBatteryOptimization = true;
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            hasOverlayPermission = Settings.canDrawOverlays(getContext());
            
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            hasBatteryOptimization = pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        }
        
        JSObject result = new JSObject();
        result.put("granted", hasOverlayPermission);
        result.put("overlayGranted", hasOverlayPermission);
        result.put("batteryOptimizationDisabled", hasBatteryOptimization);
        call.resolve(result);
    }

    /**
     * Opens "Display over other apps" and resolves once the user comes back from
     * it, with the answer — so app.js can carry on by itself instead of polling
     * and guessing when the settings screen closed.
     */
    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                && !Settings.canDrawOverlays(getContext())) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                startActivityForResult(call, intent, "overlayResult");
                return;
            } catch (Exception e) {
                Log.e(TAG, "Could not open overlay settings", e);
            }
        }
        overlayResult(call, null);
    }

    @ActivityCallback
    private void overlayResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        boolean granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.M
            || Settings.canDrawOverlays(getContext());
        JSObject out = new JSObject();
        out.put("granted", granted);
        call.resolve(out);
    }

    /**
     * Shows Android's "let app always run in background?" dialog and resolves
     * once it closes, with the answer. The dialog sits on top of the app, which
     * doesn't reliably fire visibilitychange — this is the dependable signal.
     */
    @PluginMethod
    public void requestBatteryOptimization(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !ignoringBatteryOptimizations()) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                startActivityForResult(call, intent, "batteryResult");
                return;
            } catch (Exception e) {
                // some OEM builds don't ship this dialog at all
                Log.e(TAG, "Error requesting battery optimization", e);
            }
        }
        batteryResult(call, null);
    }

    @ActivityCallback
    private void batteryResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject out = new JSObject();
        out.put("granted", ignoringBatteryOptimizations());
        call.resolve(out);
    }

    private boolean ignoringBatteryOptimizations() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }
    
    @PluginMethod
    public void startReminders(PluginCall call) {
        String naam = call.getString("naam", "राम");
        int interval = call.getInt("interval", 10);
        int dismiss = call.getInt("dismiss", 5);
        boolean vibration = call.getBoolean("vibration", true);

        Log.d(TAG, "Starting reminders: " + naam + ", interval: " + interval);

        // Check permission first — the Notification style draws no overlay
        if (!canShow(call.getString("style", "whisper"))) {
            JSObject result = new JSObject();
            result.put("success", false);
            result.put("error", "Overlay permission not granted");
            call.resolve(result);
            return;
        }

        Intent intent = new Intent(getContext(), OverlayService.class);
        intent.setAction("START");
        intent.putExtra("naam", naam);
        intent.putExtra("interval", interval);
        intent.putExtra("dismiss", dismiss);
        intent.putExtra("vibration", vibration);
        intent.putExtra("sound", call.getBoolean("sound", true));
        intent.putExtra("style", call.getString("style", "whisper"));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getContext().startForegroundService(intent);
        } else {
            getContext().startService(intent);
        }
        // the user's Start stands over any daily-schedule edge already past
        DailySchedule.noteManual(getContext());

        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }

    @PluginMethod
    public void stopReminders(PluginCall call) {
        Log.d(TAG, "Stopping reminders");
        DailySchedule.noteManual(getContext());

        Intent intent = new Intent(getContext(), OverlayService.class);
        intent.setAction("STOP");
        intent.putExtra("manual", true);
        getContext().startService(intent);

        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }

    /**
     * Real reminder status, rather than whatever the web layer last wrote to
     * localStorage. Reports "healthy" only if the service object is alive AND
     * the scheduled alarm hasn't already sailed past its due time — which is
     * how a silently-killed service gets caught.
     */
    @PluginMethod
    public void getStatus(PluginCall call) {
        SharedPreferences prefs = getContext()
            .getSharedPreferences(OverlayService.PREFS_NAME, Context.MODE_PRIVATE);

        // The daily schedule's alarms come back if a force stop wiped them, and an
        // edge that passed meanwhile is applied — so opening the app is enough to
        // put the day right.
        boolean scheduleStarted = false;
        try {
            scheduleStarted = DailySchedule.restore(getContext());
        } catch (Exception e) {
            Log.e(TAG, "getStatus: could not restore the daily schedule", e);
        }

        boolean flaggedRunning = prefs.getBoolean("reminders_running", false);
        long nextAlarm = prefs.getLong("next_alarm_time", 0);
        long lastFired = prefs.getLong("last_alarm_fired", 0);
        long now = System.currentTimeMillis();

        // two minutes of slack for Doze wobble before we call an alarm missed
        final long GRACE_MS = 2 * 60 * 1000L;
        boolean alarmOverdue = nextAlarm > 0 && now > (nextAlarm + GRACE_MS);

        boolean healthy = OverlayService.SERVICE_ALIVE && flaggedRunning && !alarmOverdue;

        // Were reminders actually broken, as opposed to the process merely having
        // been reclaimed while the alarm stayed armed (harmless — the alarm revives
        // it)? Broken = the due time sailed past, or it's still ahead but our alarm
        // no longer exists: a force stop or an OEM "clean up" wipes every alarm and
        // PendingIntent we own. app.js shows the keep-alive guide on this.
        boolean wasBroken = flaggedRunning
            && (alarmOverdue || (nextAlarm > now && !alarmArmed()));

        // Reminders are meant to be on (Stop clears the flag) but the service is
        // dead or its alarm is overdue: revive it instead of telling the user their
        // phone stopped it. A killed process leaves the alarm armed, so popups kept
        // arriving while the app said "tap Start". RESTART keeps the pending due
        // time, or fires an overdue one in 5s. If a revived service could show
        // nothing (popup style, no overlay permission), that case still reports stopped.
        if (!healthy && flaggedRunning && canShow(prefs.getString("style", "whisper"))) {
            try {
                Intent intent = new Intent(getContext(), OverlayService.class);
                intent.setAction("RESTART");
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    getContext().startForegroundService(intent);
                } else {
                    getContext().startService(intent);
                }
                healthy = true;
                // what resumeAlarmSchedule() will arm, so the countdown matches it
                if (nextAlarm <= now) nextAlarm = now + 5000L;
                Log.w(TAG, "getStatus: revived reminders (serviceAlive="
                    + OverlayService.SERVICE_ALIVE + ", overdue=" + alarmOverdue + ")");
            } catch (Exception e) {
                // e.g. not allowed to start a foreground service right now
                Log.e(TAG, "getStatus: could not revive reminders", e);
            }
        }

        // just started by the schedule: the service is on its way up
        if (scheduleStarted) {
            healthy = true;
            flaggedRunning = true;
        }

        JSObject result = new JSObject();
        result.put("running", healthy);
        result.put("serviceAlive", OverlayService.SERVICE_ALIVE);
        result.put("flaggedRunning", flaggedRunning);
        result.put("scheduleOn", prefs.getBoolean(DailySchedule.ON, false));
        result.put("scheduleInside", DailySchedule.inside(getContext()));
        result.put("alarmOverdue", alarmOverdue);
        result.put("wasBroken", wasBroken);
        result.put("nextAlarmTime", nextAlarm);
        result.put("lastAlarmFired", lastFired);
        call.resolve(result);
    }

    /**
     * Every day: reminders switch themselves on at `start` and off at `end`
     * (minutes after midnight). The reminder settings come along and are saved
     * while reminders are off, so the morning's start uses today's naam and
     * interval even if reminders never ran; a running service saves its own.
     */
    @PluginMethod
    public void setSchedule(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        int start = call.getInt("start", DailySchedule.DEFAULT_START);
        int end = call.getInt("end", DailySchedule.DEFAULT_END);
        SharedPreferences prefs = getContext()
            .getSharedPreferences(OverlayService.PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean("reminders_running", false)) {
            prefs.edit()
                .putString("naam", call.getString("naam", "राम"))
                .putInt("interval", call.getInt("interval", 10))
                .putInt("dismiss", call.getInt("dismiss", 5))
                .putBoolean("vibration", call.getBoolean("vibration", true))
                .putBoolean("sound", call.getBoolean("sound", true))
                .putString("style", call.getString("style", "whisper"))
                .apply();
        }

        boolean started = false;
        try {
            started = DailySchedule.configure(getContext(), on, start, end);
        } catch (Exception e) {
            Log.e(TAG, "Could not set the daily schedule", e);
            JSObject failed = new JSObject();
            failed.put("success", false);
            failed.put("error", e.getMessage());
            call.resolve(failed);
            return;
        }

        JSObject result = new JSObject();
        result.put("success", true);
        result.put("on", on);
        result.put("started", started);
        result.put("inside", DailySchedule.inside(getContext()));
        call.resolve(result);
    }

    /**
     * Whether a reminder in this style can appear at all. Popup styles draw over
     * other apps and need that permission; the Notification style doesn't.
     */
    private boolean canShow(String style) {
        return "notify".equals(style)
            || Build.VERSION.SDK_INT < Build.VERSION_CODES.M
            || Settings.canDrawOverlays(getContext());
    }

    /**
     * Whether the reminder alarm still exists. Same intent, request code and
     * flags as OverlayService.scheduleAlarmAt() — FLAG_NO_CREATE only looks it up.
     */
    private boolean alarmArmed() {
        Intent intent = new Intent(getContext(), AlarmReceiver.class);
        intent.setAction(AlarmReceiver.ACTION_ALARM_TRIGGER);
        return PendingIntent.getBroadcast(getContext(), 0, intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE) != null;
    }

    @PluginMethod
    public void showNow(PluginCall call) {
        String naam = call.getString("naam", "राम");
        int dismiss = call.getInt("dismiss", 5);
        boolean vibration = call.getBoolean("vibration", true);

        Log.d(TAG, "Show overlay now: " + naam);

        // Check permission
        if (!canShow(call.getString("style", "whisper"))) {
            JSObject result = new JSObject();
            result.put("success", false);
            result.put("error", "Overlay permission not granted");
            call.resolve(result);
            return;
        }

        Intent intent = new Intent(getContext(), OverlayService.class);
        intent.setAction("SHOW_NOW");
        intent.putExtra("naam", naam);
        intent.putExtra("dismiss", dismiss);
        intent.putExtra("vibration", vibration);
        intent.putExtra("sound", call.getBoolean("sound", true));
        intent.putExtra("style", call.getString("style", "whisper"));
        intent.putExtra("preview", call.getBoolean("preview", false));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getContext().startForegroundService(intent);
        } else {
            getContext().startService(intent);
        }

        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }

    /**
     * Naam volume, 10–100%. Written straight to prefs rather than passed along
     * as an intent extra: the service reads it each time it plays, so every path
     * that starts a reminder (alarm, watchdog, boot, restart) picks it up with no
     * extra plumbing.
     */
    @PluginMethod
    public void setVolume(PluginCall call) {
        int volume = Math.max(10, Math.min(100, call.getInt("volume", 100)));
        getContext().getSharedPreferences(OverlayService.PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putInt("volume", volume).apply();

        JSObject result = new JSObject();
        result.put("success", true);
        result.put("volume", volume);
        call.resolve(result);
    }

    private MediaPlayer previewPlayer;

    /**
     * Plays the naam once, through the same channel and at the same gain a real
     * reminder uses. The web <audio> preview went through the media stream, so on
     * a phone with media muted it was silent while reminders were loud.
     */
    @PluginMethod
    public void previewSound(PluginCall call) {
        String naam = call.getString("naam", "राम");
        stopPreview();

        JSObject result = new JSObject();
        MediaPlayer mp = null;
        try {
            mp = OverlayService.openNaamPlayer(getContext(), naam);
            if (mp == null) {
                result.put("played", false);
                call.resolve(result);
                return;
            }
            float gain = OverlayService.naamGain(getContext());
            mp.setVolume(gain, gain);
            mp.setOnCompletionListener(p -> stopPreview());
            mp.start();
            synchronized (this) { previewPlayer = mp; }
            mp = null;
            result.put("played", true);
        } catch (Exception e) {
            Log.e(TAG, "Could not preview naam sound", e);
            result.put("played", false);
            result.put("error", e.getMessage());
        } finally {
            if (mp != null) {
                try { mp.release(); } catch (Exception ignored) { }
            }
        }
        call.resolve(result);
    }

    private void stopPreview() {
        MediaPlayer p;
        synchronized (this) {
            p = previewPlayer;
            previewPlayer = null;
        }
        if (p == null) return;
        try { p.setOnCompletionListener(null); } catch (Exception ignored) { }
        try {
            if (p.isPlaying()) p.stop();
        } catch (Exception ignored) {
            // error state — release() below still has to run
        } finally {
            try { p.release(); } catch (Exception ignored) { }
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopPreview();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void updateSettings(PluginCall call) {
        String naam = call.getString("naam", "राम");
        int interval = call.getInt("interval", 10);
        int dismiss = call.getInt("dismiss", 5);
        boolean vibration = call.getBoolean("vibration", true);

        Intent intent = new Intent(getContext(), OverlayService.class);
        intent.setAction("UPDATE");
        intent.putExtra("naam", naam);
        intent.putExtra("interval", interval);
        intent.putExtra("dismiss", dismiss);
        intent.putExtra("vibration", vibration);
        intent.putExtra("sound", call.getBoolean("sound", true));
        intent.putExtra("style", call.getString("style", "whisper"));
        getContext().startService(intent);

        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }

    @PluginMethod
    public void getHistory(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(
                OverlayService.PREFS_NAME, Context.MODE_PRIVATE);
            
            JSObject result = new JSObject();
            result.put("totalChants", prefs.getInt("chant_total", 0));
            
            // Weekly data: get chant counts for Mon-Sun of current week
            Calendar cal = Calendar.getInstance();
            int dayOfWeek = cal.get(Calendar.DAY_OF_WEEK);
            int daysFromMonday = (dayOfWeek + 5) % 7; // Mon=0
            cal.add(Calendar.DAY_OF_YEAR, -daysFromMonday);
            
            SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
            JSONArray weeklyData = new JSONArray();
            for (int i = 0; i < 7; i++) {
                String dateKey = "chant_" + sdf.format(cal.getTime());
                weeklyData.put(prefs.getInt(dateKey, 0));
                cal.add(Calendar.DAY_OF_YEAR, 1);
            }
            result.put("weeklyData", weeklyData);
            
            // Recent activity
            String recentJson = prefs.getString("recent_chants", "[]");
            result.put("recentActivity", new JSONArray(recentJson));

            // Days with a jap, for the streak: the long-kept list, plus the last
            // 8 days of per-day counts — which covers reminders that fired
            // before the list existed.
            java.util.LinkedHashSet<String> days = new java.util.LinkedHashSet<>();
            for (String day : prefs.getString("jap_days", "").split(",")) {
                if (!day.isEmpty()) days.add(day);
            }
            Calendar back = Calendar.getInstance();
            for (int i = 0; i < 8; i++) {
                String day = sdf.format(back.getTime());
                if (prefs.getInt("chant_" + day, 0) > 0) days.add(day);
                back.add(Calendar.DAY_OF_YEAR, -1);
            }
            result.put("japDays", android.text.TextUtils.join(",", days));

            call.resolve(result);
        } catch (Exception e) {
            Log.e(TAG, "Error getting history", e);
            JSObject result = new JSObject();
            result.put("totalChants", 0);
            result.put("weeklyData", new JSONArray());
            result.put("recentActivity", new JSONArray());
            call.resolve(result);
        }
    }

    /**
     * UI haptics: tick | tap | heavy | success | warn. Android 10+ plays the
     * device's own tuned click effects — crisp on a good motor, never the long
     * buzz a raw waveform gives on a cheap one. Older phones get short, soft
     * pulses. The app's vibration switch is checked in app.js before calling.
     */
    @PluginMethod
    public void haptic(PluginCall call) {
        String kind = call.getString("kind", "tap");
        try {
            Vibrator v;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getContext().getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                v = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (v != null && v.hasVibrator()) {
                if ("warn".equals(kind)) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        v.vibrate(VibrationEffect.createWaveform(
                            new long[]{0, 22, 70, 30}, new int[]{0, 200, 0, 255}, -1));
                    } else {
                        v.vibrate(new long[]{0, 22, 70, 30}, -1);
                    }
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    int effect;
                    switch (kind) {
                        case "tick": effect = VibrationEffect.EFFECT_TICK; break;
                        case "heavy": effect = VibrationEffect.EFFECT_HEAVY_CLICK; break;
                        case "success": effect = VibrationEffect.EFFECT_DOUBLE_CLICK; break;
                        default: effect = VibrationEffect.EFFECT_CLICK;
                    }
                    v.vibrate(VibrationEffect.createPredefined(effect));
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    if ("success".equals(kind)) {
                        v.vibrate(VibrationEffect.createWaveform(
                            new long[]{0, 16, 70, 12}, new int[]{0, 170, 0, 120}, -1));
                    } else {
                        long ms = "tick".equals(kind) ? 10 : "heavy".equals(kind) ? 28 : 15;
                        int amp = "tick".equals(kind) ? 80 : "heavy".equals(kind) ? 255 : 150;
                        v.vibrate(VibrationEffect.createOneShot(ms, amp));
                    }
                } else {
                    v.vibrate("tick".equals(kind) ? 10 : "heavy".equals(kind) ? 28 : 15);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "haptic failed: " + kind, e);
        }
        call.resolve();
    }

    @PluginMethod
    public void getBrandInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("manufacturer", Build.MANUFACTURER.toLowerCase(Locale.ROOT));
        result.put("brand", Build.BRAND.toLowerCase(Locale.ROOT));
        result.put("model", Build.MODEL);
        call.resolve(result);
    }

    @PluginMethod
    public void openBrandBatterySettings(PluginCall call) {
        String manufacturer = Build.MANUFACTURER.toLowerCase(Locale.ROOT);
        String brand = Build.BRAND.toLowerCase(Locale.ROOT);
        
        List<Intent> intents = new ArrayList<>();
        String brandName = "Android";
        String instructions = "";
        
        if (manufacturer.contains("samsung")) {
            brandName = "Samsung";
            instructions = "Sleeping apps → Remove this app from list";
            // Sleeping apps / Battery usage limits
            intents.add(newComponentIntent("com.samsung.android.lool", "com.samsung.android.lool.ui.battery.BatterySwapActivity"));
            // Battery settings
            intents.add(newComponentIntent("com.samsung.android.lool", "com.samsung.android.lool.ui.battery.BatteryActivity"));
            // Device care
            intents.add(newComponentIntent("com.samsung.android.lool", "com.samsung.android.lool.DeviceCareMainActivity"));
            
        } else if (manufacturer.contains("xiaomi") || manufacturer.contains("redmi") || brand.contains("poco")) {
            brandName = manufacturer.contains("redmi") ? "Redmi" : brand.contains("poco") ? "POCO" : "Xiaomi";
            instructions = "AutoStart → Enable for this app";
            // AutoStart Manager
            intents.add(newComponentIntent("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"));
            // Battery saver hidden apps
            intents.add(newComponentIntent("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"));
            // Security Center main
            intents.add(newComponentIntent("com.miui.securitycenter", "com.miui.securitycenter.MainActivity"));
            
        } else if (manufacturer.contains("oneplus") || manufacturer.contains("oppo") || brand.contains("oneplus")) {
            brandName = manufacturer.contains("oneplus") || brand.contains("oneplus") ? "OnePlus" : "Oppo";
            instructions = "Auto-launch → Enable for this app";
            // ColorOS / OxygenOS startup manager
            intents.add(newComponentIntent("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"));
            intents.add(newComponentIntent("com.oplus.safe", "com.oplus.safe.permission.startup.StartupAppListActivity"));
            intents.add(newComponentIntent("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"));
            // Battery optimization
            intents.add(newComponentIntent("com.coloros.oppoguardelf", "com.coloros.powermanager.fuelgaue.PowerUsageModelActivity"));
            
        } else if (manufacturer.contains("vivo")) {
            brandName = "Vivo";
            instructions = "Background activity → Allow for this app";
            // Background startup manager
            intents.add(newComponentIntent("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"));
            // iQOO secure
            intents.add(newComponentIntent("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"));
            // Vivo energy
            intents.add(newComponentIntent("com.vivo.abe", "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"));
            
        } else if (manufacturer.contains("realme")) {
            brandName = "Realme";
            instructions = "Auto-launch → Enable for this app";
            // Realme uses ColorOS base
            intents.add(newComponentIntent("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"));
            intents.add(newComponentIntent("com.oplus.safe", "com.oplus.safe.permission.startup.StartupAppListActivity"));
            intents.add(newComponentIntent("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"));
            
        } else if (manufacturer.contains("huawei") || manufacturer.contains("honor")) {
            brandName = manufacturer.contains("honor") ? "Honor" : "Huawei";
            instructions = "App launch → Manage manually → Enable all toggles";
            // Startup manager
            intents.add(newComponentIntent("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"));
            // Protected apps (older EMUI)
            intents.add(newComponentIntent("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"));
            // Battery / Power manager
            intents.add(newComponentIntent("com.huawei.systemmanager", "com.huawei.systemmanager.power.ui.HwPowerManagerActivity"));
            
        } else if (manufacturer.contains("nokia")) {
            brandName = "Nokia";
            instructions = "DuraSpeed → Disable, or Battery optimization → Don't optimize";
            // DuraSpeed (Evenwell)
            intents.add(newComponentIntent("com.evenwell.powersaving.g3", "com.evenwell.powersaving.g3.exception.PowerSaverExceptionActivity"));
            intents.add(newComponentIntent("com.hmd.devicemanager", "com.hmd.devicemanager.appmanager.AppManagerActivity"));
            
        } else if (manufacturer.contains("asus")) {
            brandName = "Asus";
            instructions = "Auto-start Manager → Enable for this app";
            // Mobile Manager autostart
            intents.add(newComponentIntent("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity"));
            intents.add(newComponentIntent("com.asus.mobilemanager", "com.asus.mobilemanager.entry.FunctionActivity"));
            
        } else if (manufacturer.contains("lenovo")) {
            brandName = "Lenovo";
            instructions = "Background App Management → Allow this app";
            intents.add(newComponentIntent("com.lenovo.powersetting", "com.lenovo.powersetting.LenovoPowerSettingActivity"));
            intents.add(newComponentIntent("com.lenovo.security", "com.lenovo.security.homepage.HomepageActivity"));
            
        } else if (manufacturer.contains("tecno") || manufacturer.contains("infinix") || manufacturer.contains("itel")) {
            brandName = manufacturer.contains("infinix") ? "Infinix" : manufacturer.contains("itel") ? "itel" : "Tecno";
            instructions = "Auto start → Enable for this app";
            // Transsion Phone Master
            intents.add(newComponentIntent("com.transsion.phonemaster", "com.cxinventor.file.launcher.activity.AppStartActivity"));
            intents.add(newComponentIntent("com.transsion.phonemanager", "com.cxinventor.file.launcher.activity.AppStartActivity"));
            
        } else if (manufacturer.contains("sony")) {
            brandName = "Sony";
            instructions = "Battery → STAMINA mode → Apps → Don't optimize";
            intents.add(newComponentIntent("com.sonymobile.cta", "com.sonymobile.cta.SomcCTAMainActivity"));
            
        } else if (manufacturer.contains("motorola")) {
            brandName = "Motorola";
            instructions = "Battery optimization → Don't optimize for this app";
            // Motorola uses stock-ish Android
        } else if (manufacturer.contains("blackview") || manufacturer.contains("doogee") || manufacturer.contains("oukitel")) {
            brandName = manufacturer.substring(0, 1).toUpperCase() + manufacturer.substring(1);
            instructions = "Battery optimization → Don't optimize for this app";
            // MediaTek-based, usually stock-ish
        } else if (manufacturer.contains("google")) {
            brandName = "Google Pixel";
            instructions = "Battery → Battery optimization → All apps → Don't optimize";
            // Stock Android - use standard settings
        } else if (manufacturer.contains("meizu")) {
            brandName = "Meizu";
            instructions = "Battery → App standby → Allow background";
            intents.add(newComponentIntent("com.meizu.safe", "com.meizu.safe.security.SHOW_APPSEC"));
        }
        
        // Try brand-specific intents
        boolean opened = false;
        for (Intent intent : intents) {
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                opened = true;
                break;
            } catch (Exception e) {
                Log.d(TAG, "Intent failed: " + intent.getComponent());
            }
        }
        
        // Fallback 1: Standard battery optimization settings
        if (!opened) {
            try {
                Intent batteryIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                batteryIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(batteryIntent);
                opened = true;
                instructions = "Find Naam Jap Reminder → Don't optimize";
            } catch (Exception e) {
                Log.d(TAG, "Battery optimization settings failed");
            }
        }
        
        // Fallback 2: App details settings
        if (!opened) {
            try {
                Intent appIntent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                appIntent.setData(Uri.parse("package:" + getContext().getPackageName()));
                appIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(appIntent);
                opened = true;
                instructions = "Battery → Allow background activity";
            } catch (Exception e) {
                Log.e(TAG, "All settings intents failed");
            }
        }
        
        JSObject result = new JSObject();
        result.put("brand", brandName);
        result.put("opened", opened);
        result.put("instructions", instructions);
        call.resolve(result);
    }

    /**
     * Opens the one settings screen a step of the keep-alive guide needs (see
     * keepSteps() in app.js). Each step lists the screens it has lived on across
     * that brand's OS versions, newest first; none of these are public APIs and
     * makers move them, so every step ends on this app's own App info page, from
     * where the setting is a tap or two away. `fallback` tells the app it landed
     * there, so it can say where to look.
     */
    @PluginMethod
    public void openKeepStep(PluginCall call) {
        String step = call.getString("step", "");
        Context ctx = getContext();
        String pkg = ctx.getPackageName();
        List<Intent> intents = new ArrayList<>();

        switch (step) {
            // ---- Xiaomi / Redmi / POCO: MIUI and HyperOS ----
            case "mi_autostart":
                intents.add(newComponentIntent("com.miui.securitycenter",
                    "com.miui.permcenter.autostart.AutoStartManagementActivity"));
                break;
            case "mi_battery": {
                // straight to this app's own battery saver choice
                Intent i = newComponentIntent("com.miui.powerkeeper",
                    "com.miui.powerkeeper.ui.HiddenAppsConfigActivity");
                i.putExtra("package_name", pkg);
                i.putExtra("package_label", appLabel());
                intents.add(i);
                break;
            }
            case "mi_popup": {
                // "Other permissions": background pop-ups and Show on lock screen
                String[] editors = {
                    "com.miui.permcenter.permissions.PermissionsEditorActivity",
                    "com.miui.permcenter.permissions.AppPermissionsEditorActivity"
                };
                for (String cls : editors) {
                    Intent i = new Intent("miui.intent.action.APP_PERM_EDITOR");
                    i.setClassName("com.miui.securitycenter", cls);
                    i.putExtra("extra_pkgname", pkg);
                    intents.add(i);
                }
                Intent byAction = new Intent("miui.intent.action.APP_PERM_EDITOR");
                byAction.putExtra("extra_pkgname", pkg);
                intents.add(byAction);
                break;
            }

            // ---- Samsung: One UI ----
            case "ss_never_sleep": {
                // Samsung's documented deeplink; activity_type 2 = Never sleeping apps
                Intent i = new Intent("com.samsung.android.sm.ACTION_OPEN_CHECKABLE_LISTACTIVITY");
                i.setPackage("com.samsung.android.lool");
                i.putExtra("activity_type", 2);
                intents.add(i);
                intents.add(newComponentIntent("com.samsung.android.lool",
                    "com.samsung.android.lool.ui.battery.BatteryActivity"));
                break;
            }

            // ---- Oppo / Realme / OnePlus: ColorOS, realme UI, OxygenOS ----
            case "op_autolaunch":
                intents.add(newComponentIntent("com.oplus.safe",
                    "com.oplus.safe.permission.startup.StartupAppListActivity"));
                intents.add(newComponentIntent("com.coloros.safecenter",
                    "com.coloros.safecenter.startupapp.StartupAppListActivity"));
                intents.add(newComponentIntent("com.coloros.safecenter",
                    "com.coloros.safecenter.permission.startup.StartupAppListActivity"));
                intents.add(newComponentIntent("com.oppo.safe",
                    "com.oppo.safe.permission.startup.StartupAppListActivity"));
                break;
            case "op_battery":
                // ColorOS 13+ keeps Allow background / foreground activity and
                // auto launch on App info → Battery usage: App info is the target
                break;

            // ---- Vivo / iQOO: Funtouch OS, OriginOS ----
            case "vv_bgpower":
                intents.add(newComponentIntent("com.vivo.abe",
                    "com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"));
                intents.add(newComponentIntent("com.iqoo.powersaving",
                    "com.iqoo.powersaving.PowerSavingManagerActivity"));
                break;
            case "vv_autostart":
                intents.add(newComponentIntent("com.vivo.permissionmanager",
                    "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"));
                intents.add(newComponentIntent("com.iqoo.secure",
                    "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"));
                intents.add(newComponentIntent("com.vivo.permissionmanager",
                    "com.vivo.permissionmanager.activity.PurviewTabActivity"));
                break;

            // ---- Huawei (EMUI) / Honor (MagicOS: its own package since the split) ----
            case "hw_launch":
                intents.add(newComponentIntent("com.hihonor.systemmanager",
                    "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"));
                intents.add(newComponentIntent("com.huawei.systemmanager",
                    "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"));
                intents.add(newComponentIntent("com.huawei.systemmanager",
                    "com.huawei.systemmanager.optimize.process.ProtectActivity"));
                break;

            // ---- Tecno / Infinix / itel: HiOS, XOS, itel OS ----
            case "tr_autostart":
                intents.add(newComponentIntent("com.transsion.phonemaster",
                    "com.cxinventor.file.launcher.activity.AppStartActivity"));
                intents.add(newComponentIntent("com.transsion.phonemanager",
                    "com.cxinventor.file.launcher.activity.AppStartActivity"));
                break;

            // ---- Asus ----
            case "as_autostart":
                intents.add(newComponentIntent("com.asus.mobilemanager",
                    "com.asus.mobilemanager.autostart.AutoStartActivity"));
                intents.add(newComponentIntent("com.asus.mobilemanager",
                    "com.asus.mobilemanager.entry.FunctionActivity"));
                break;

            // ---- Nokia (HMD): DuraSpeed ----
            case "nk_duraspeed":
                intents.add(newComponentIntent("com.evenwell.powersaving.g3",
                    "com.evenwell.powersaving.g3.exception.PowerSaverExceptionActivity"));
                break;
        }

        int brandScreens = intents.size();
        Intent appInfo = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        appInfo.setData(Uri.parse("package:" + pkg));
        intents.add(appInfo);

        int openedAt = -1;
        for (int n = 0; n < intents.size(); n++) {
            Intent intent = intents.get(n);
            try {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
                openedAt = n;
                break;
            } catch (Exception e) {
                // not on this phone or not exported here: try the next one
                Log.d(TAG, "openKeepStep " + step + ": no " + intent.getComponent() + " / " + intent.getAction());
            }
        }

        JSObject result = new JSObject();
        result.put("opened", openedAt >= 0);
        // landed on App info, though the step had a screen of its own to try
        result.put("fallback", openedAt == brandScreens && brandScreens > 0);
        call.resolve(result);
    }

    /**
     * This app's own App info page, where Permissions is one tap away. Used when
     * Android has stopped asking for a permission (denied twice), so the only
     * way left to grant it is by hand.
     */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        JSObject result = new JSObject();
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            result.put("opened", true);
        } catch (Exception e) {
            Log.e(TAG, "Could not open App info", e);
            result.put("opened", false);
        }
        call.resolve(result);
    }

    /**
     * The last backup for "Make voice": the phone's own text-to-speech (Google's,
     * on most phones) says the naam into a WAV file — offline, free, about a
     * second. Used when the voice server can't make one (no internet, voices
     * off). Male is the same Hindi voice made deeper and slower; Female is it
     * as it is. Resolves { ok, b64 } or { ok: false, error: "no_engine" |
     * "no_hindi" | "failed" | "timeout" }.
     */
    @PluginMethod
    public void speakNaamToFile(PluginCall call) {
        final String naam = call.getString("naam", "").trim();
        final boolean male = !"devi".equals(call.getString("voice", "maharaj"));
        if (naam.isEmpty()) {
            JSObject r = new JSObject();
            r.put("ok", false);
            r.put("error", "failed");
            call.resolve(r);
            return;
        }
        final Context ctx = getContext();
        final File out = new File(ctx.getCacheDir(), "naam_tts.wav");
        //noinspection ResultOfMethodCallIgnored
        out.delete();
        final Handler main = new Handler(Looper.getMainLooper());
        final AtomicBoolean settled = new AtomicBoolean(false);
        final TextToSpeech[] engine = new TextToSpeech[1];

        // resolves once, from whichever comes first: done, an error, or the timeout
        final java.util.function.Consumer<JSObject> finish = result -> {
            if (!settled.compareAndSet(false, true)) return;
            main.post(() -> {
                try { if (engine[0] != null) engine[0].shutdown(); } catch (Exception ignored) { }
            });
            call.resolve(result);
        };
        final java.util.function.Consumer<String> fail = error -> {
            JSObject r = new JSObject();
            r.put("ok", false);
            r.put("error", error);
            finish.accept(r);
        };

        // some engines report ready from inside the constructor, before engine[0]
        // is set — posting the work lets the constructor finish first
        engine[0] = new TextToSpeech(ctx, status -> main.post(() -> {
            TextToSpeech tts = engine[0];
            if (status != TextToSpeech.SUCCESS || tts == null) { fail.accept("no_engine"); return; }
            int lang = tts.setLanguage(new Locale("hi", "IN"));
            if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) {
                fail.accept("no_hindi");
                return;
            }
            // the best Hindi voice already on the phone — offline, so it works
            // without internet and never stalls on a download
            try {
                Voice best = null;
                for (Voice v : tts.getVoices()) {
                    if (v.getLocale() == null || !"hi".equals(v.getLocale().getLanguage())) continue;
                    if (v.isNetworkConnectionRequired()) continue;
                    if (v.getFeatures() != null
                        && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                    if (best == null || v.getQuality() > best.getQuality()) best = v;
                }
                if (best != null) tts.setVoice(best);
            } catch (Exception ignored) { }
            tts.setPitch(male ? 0.8f : 1.0f);
            tts.setSpeechRate(male ? 0.85f : 0.95f);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) { }
                @Override public void onDone(String id) {
                    try {
                        byte[] bytes = readAll(out);
                        if (bytes.length < 1000) { fail.accept("failed"); return; }
                        JSObject r = new JSObject();
                        r.put("ok", true);
                        r.put("b64", "data:audio/wav;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP));
                        finish.accept(r);
                    } catch (Exception e) {
                        Log.e(TAG, "Could not read the phone's voice file", e);
                        fail.accept("failed");
                    }
                }
                @Override public void onError(String id) { fail.accept("failed"); }
                @Override public void onError(String id, int code) { fail.accept("failed"); }
            });
            if (tts.synthesizeToFile(naam, new Bundle(), out, "naam") != TextToSpeech.SUCCESS) {
                fail.accept("failed");
            }
        }));
        main.postDelayed(() -> fail.accept("timeout"), 15_000L);
    }

    /** Where the user can download the Hindi voice when the phone hasn't got it. */
    @PluginMethod
    public void openVoiceDataSettings(PluginCall call) {
        JSObject result = new JSObject();
        Intent[] tries = {
            new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA),
            new Intent("com.android.settings.TTS_SETTINGS")
        };
        boolean opened = false;
        for (Intent i : tries) {
            try {
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                opened = true;
                break;
            } catch (Exception ignored) { }
        }
        result.put("opened", opened);
        call.resolve(result);
    }

    private static byte[] readAll(File f) throws java.io.IOException {
        try (java.io.FileInputStream in = new java.io.FileInputStream(f);
             java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream()) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) != -1) buf.write(chunk, 0, n);
            return buf.toByteArray();
        }
    }

    private String appLabel() {
        try {
            return getContext().getApplicationInfo().loadLabel(getContext().getPackageManager()).toString();
        } catch (Exception e) {
            return "Naam Jap Reminder";
        }
    }

    @PluginMethod
    public void saveCustomSound(PluginCall call) {
        String base64Data = call.getString("soundBase64", "");
        if (base64Data.isEmpty()) {
            JSObject result = new JSObject();
            result.put("success", false);
            result.put("error", "No sound data provided");
            call.resolve(result);
            return;
        }
        
        File soundFile = new File(getContext().getFilesDir(), "custom_naam_sound.mp3");
        // Stage to a temp file and only swap it in once it is proven playable, so a
        // bad pick can never replace a sound that was already working, and a write
        // interrupted halfway (storage full, process killed) can't go live either.
        File tempFile = new File(getContext().getFilesDir(), "custom_naam_sound.tmp");

        try {
            // Strip data URI prefix (e.g. "data:audio/mpeg;base64,")
            String rawBase64 = base64Data;
            if (rawBase64.contains(",")) {
                rawBase64 = rawBase64.substring(rawBase64.indexOf(",") + 1);
            }

            byte[] soundBytes = Base64.decode(rawBase64, Base64.DEFAULT);
            if (soundBytes.length == 0) {
                respondSoundError(call, "That file appears to be empty.");
                return;
            }

            try (FileOutputStream fos = new FileOutputStream(tempFile)) {
                fos.write(soundBytes);
                fos.flush();
            }

            // Actually decode it. The file picker's accept filter is only a hint —
            // users can hand us a renamed non-audio file or a codec this device
            // can't play, and without this check the failure would only surface
            // as silence at reminder time with nothing explaining why.
            int durationMs = probeAudioDuration(tempFile);
            if (durationMs < 0) {
                tempFile.delete();
                respondSoundError(call, "That file couldn't be played. Try a normal MP3.");
                return;
            }

            if (soundFile.exists() && !soundFile.delete()) {
                Log.w(TAG, "Could not remove previous custom sound");
            }
            if (!tempFile.renameTo(soundFile)) {
                tempFile.delete();
                respondSoundError(call, "Could not save the sound file.");
                return;
            }

            Log.d(TAG, "Custom sound saved: " + soundFile.getAbsolutePath()
                + " (" + soundBytes.length + " bytes, " + durationMs + "ms)");

            JSObject result = new JSObject();
            result.put("success", true);
            result.put("path", soundFile.getAbsolutePath());
            result.put("size", soundBytes.length);
            result.put("duration", durationMs);
            call.resolve(result);
        } catch (Exception e) {
            Log.e(TAG, "Error saving custom sound", e);
            tempFile.delete();
            respondSoundError(call, e.getMessage());
        }
    }

    /** @return duration in ms, or -1 if the file can't be decoded on this device. */
    private int probeAudioDuration(File file) {
        MediaPlayer probe = null;
        try {
            probe = new MediaPlayer();
            probe.setDataSource(file.getAbsolutePath());
            probe.prepare();
            int d = probe.getDuration();
            return d > 0 ? d : 0;
        } catch (Exception e) {
            Log.w(TAG, "Custom sound failed to decode: " + e.getMessage());
            return -1;
        } finally {
            if (probe != null) {
                try { probe.release(); } catch (Exception ignored) { }
            }
        }
    }

    private void respondSoundError(PluginCall call, String message) {
        JSObject result = new JSObject();
        result.put("success", false);
        result.put("error", message == null ? "Unknown error" : message);
        call.resolve(result);
    }

    @PluginMethod
    public void deleteCustomSound(PluginCall call) {
        try {
            File soundFile = new File(getContext().getFilesDir(), "custom_naam_sound.mp3");
            boolean deleted = false;
            if (soundFile.exists()) {
                deleted = soundFile.delete();
            }
            
            Log.d(TAG, "Custom sound deleted: " + deleted);
            
            JSObject result = new JSObject();
            result.put("success", true);
            result.put("deleted", deleted);
            call.resolve(result);
        } catch (Exception e) {
            Log.e(TAG, "Error deleting custom sound", e);
            JSObject result = new JSObject();
            result.put("success", false);
            result.put("error", e.getMessage());
            call.resolve(result);
        }
    }
    
    /**
     * Google Play's own rating sheet, over the app. Play decides whether it
     * actually appears (it limits how often), and never says whether the person
     * rated — so this reports how long the flow took: when the sheet didn't show,
     * it completes almost at once, and the app falls back to the store.
     */
    @PluginMethod
    public void requestReview(PluginCall call) {
        if (getActivity() == null) {
            JSObject r = new JSObject();
            r.put("ok", false);
            call.resolve(r);
            return;
        }
        ReviewManager manager = ReviewManagerFactory.create(getContext());
        manager.requestReviewFlow().addOnCompleteListener(request -> {
            if (!request.isSuccessful()) {
                // not installed from Play, no Play services, or offline
                JSObject r = new JSObject();
                r.put("ok", false);
                call.resolve(r);
                return;
            }
            ReviewInfo info = request.getResult();
            long began = System.currentTimeMillis();
            manager.launchReviewFlow(getActivity(), info).addOnCompleteListener(done -> {
                JSObject r = new JSObject();
                r.put("ok", true);
                r.put("ms", System.currentTimeMillis() - began);
                call.resolve(r);
            });
        });
    }

    /**
     * This app's page in the Play Store app itself — not a bare market:// link,
     * which other stores (Xiaomi, Oppo, Vivo…) claim on their phones. Without the
     * Play Store, the page in the browser.
     */
    @PluginMethod
    public void openStore(PluginCall call) {
        String pkg = getContext().getPackageName();
        Intent play = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + pkg));
        play.setPackage("com.android.vending");
        play.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        JSObject r = new JSObject();
        try {
            getContext().startActivity(play);
            r.put("opened", "play");
        } catch (Exception noPlay) {
            try {
                Intent web = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://play.google.com/store/apps/details?id=" + pkg));
                web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(web);
                r.put("opened", "web");
            } catch (Exception e) {
                Log.e(TAG, "Could not open the store", e);
                r.put("opened", "none");
            }
        }
        call.resolve(r);
    }

    private Intent newComponentIntent(String pkg, String cls) {
        Intent intent = new Intent();
        intent.setComponent(new ComponentName(pkg, cls));
        return intent;
    }
}
