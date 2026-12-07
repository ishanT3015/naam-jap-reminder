package com.naamjaap.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;

import androidx.work.WorkManager;

import java.util.Calendar;

/**
 * Every day: reminders switch themselves on at a start time and off at an end
 * time, with the naam and interval the user last set — so nobody has to remember
 * Start each morning.
 *
 * One alarm per edge, each re-armed for the next day when it fires — and again on
 * boot, on app update and whenever the app opens, so an alarm a force stop wiped
 * comes back. An edge missed meanwhile (the phone was off) is caught up then.
 *
 * Start and Stop in the app still work in between: the user's last say stands
 * until the next edge. A missed edge is not caught up if the user has pressed
 * Start or Stop since.
 */
public class DailySchedule extends BroadcastReceiver {
    private static final String TAG = "DailySchedule";
    static final String ACTION_START = "com.naamjaap.app.SCHEDULE_START";
    static final String ACTION_STOP = "com.naamjaap.app.SCHEDULE_STOP";
    private static final int RC_START = 41, RC_STOP = 42;

    // in OverlayService.PREFS_NAME, beside the reminder settings
    static final String ON = "schedule_on";
    static final String START_MIN = "schedule_start";       // minutes after midnight
    static final String END_MIN = "schedule_end";
    static final String HANDLED = "schedule_handled";       // when an edge was last applied
    static final String MANUAL_AT = "schedule_manual_at";   // when the user last pressed Start or Stop
    static final int DEFAULT_START = 6 * 60, DEFAULT_END = 22 * 60;

    @Override
    public void onReceive(Context context, Intent intent) {
        // held to its timeout, like AlarmReceiver's: starting the service is only queued here
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NaamJaap::ScheduleWakeLock").acquire(15 * 1000L);
        }
        try {
            SharedPreferences prefs = prefs(context);
            if (!prefs.getBoolean(ON, false)) {
                cancel(context);
                return;
            }
            String action = intent.getAction();
            boolean done = true;
            if (ACTION_START.equals(action)) {
                Log.d(TAG, "Start edge: reminders on");
                // if it couldn't start now, leave it un-handled: opening the app catches it up
                done = startNow(context);
            } else if (ACTION_STOP.equals(action)) {
                Log.d(TAG, "Stop edge: reminders off");
                stopNow(context);
            }
            if (done) prefs.edit().putLong(HANDLED, System.currentTimeMillis()).apply();
            // tomorrow's edges
            arm(context);
        } catch (Exception e) {
            Log.e(TAG, "Schedule edge failed", e);
        }
    }

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(OverlayService.PREFS_NAME, Context.MODE_PRIVATE);
    }

    /**
     * The app saved the schedule. Switching it on inside the hours starts
     * reminders now; outside them, or when only the hours moved, whatever is
     * running stays as it is and the coming edges take over. Switching it off
     * cancels both edges and leaves reminders as they are.
     *
     * @return whether this started reminders just now
     */
    static boolean configure(Context ctx, boolean on, int startMin, int endMin) {
        SharedPreferences prefs = prefs(ctx);
        boolean wasOn = prefs.getBoolean(ON, false);
        SharedPreferences.Editor edit = prefs.edit()
            .putBoolean(ON, on)
            .putInt(START_MIN, clampMinute(startMin))
            .putInt(END_MIN, clampMinute(endMin));
        if (on && !wasOn) {
            edit.putLong(HANDLED, 0).putLong(MANUAL_AT, 0);
        } else {
            edit.putLong(HANDLED, System.currentTimeMillis());
        }
        edit.apply();

        if (!on) {
            cancel(ctx);
            return false;
        }
        arm(ctx);
        return catchUp(ctx, !wasOn);
    }

    /**
     * Boot, app update, app opened: re-arm both edges, and catch up on one that
     * passed with nothing to apply it.
     *
     * @return whether this started reminders just now
     */
    static boolean restore(Context ctx) {
        if (!prefs(ctx).getBoolean(ON, false)) return false;
        arm(ctx);
        return catchUp(ctx, false);
    }

    /** The user pressed Start or Stop: their say stands over any edge already past. */
    static void noteManual(Context ctx) {
        prefs(ctx).edit().putLong(MANUAL_AT, System.currentTimeMillis()).apply();
    }

    /** Whether now is inside the hours, for the app. */
    static boolean inside(Context ctx) {
        SharedPreferences prefs = prefs(ctx);
        long now = System.currentTimeMillis();
        return latest(prefs.getInt(START_MIN, DEFAULT_START), now) > latest(prefs.getInt(END_MIN, DEFAULT_END), now);
    }

    /**
     * Apply the latest edge if it hasn't been — unless the user has pressed Start
     * or Stop since it passed: then their choice stands.
     *
     * @param startOnly only ever start (the schedule was just switched on)
     * @return whether this started reminders
     */
    private static boolean catchUp(Context ctx, boolean startOnly) {
        SharedPreferences prefs = prefs(ctx);
        long now = System.currentTimeMillis();
        long lastStart = latest(prefs.getInt(START_MIN, DEFAULT_START), now);
        long lastEnd = latest(prefs.getInt(END_MIN, DEFAULT_END), now);
        long edge = Math.max(lastStart, lastEnd);
        if (prefs.getLong(HANDLED, 0) >= edge || prefs.getLong(MANUAL_AT, 0) >= edge) return false;

        boolean started = false;
        if (lastStart > lastEnd) {
            Log.d(TAG, "Catching up a start edge");
            started = startNow(ctx);
            if (!started) return false;     // try again next time: app opened, boot
        } else if (!startOnly) {
            Log.d(TAG, "Catching up a stop edge");
            stopNow(ctx);
        }
        prefs.edit().putLong(HANDLED, now).apply();
        return started;
    }

    /** Reminders on, as Start does, with the settings last saved. */
    private static boolean startNow(Context ctx) {
        SharedPreferences prefs = prefs(ctx);
        String style = prefs.getString("style", "whisper");
        if (!canShow(ctx, style)) {
            Log.w(TAG, "Not starting: this style needs \"Display over other apps\"");
            return false;
        }
        Intent intent = new Intent(ctx, OverlayService.class);
        intent.setAction("START");
        intent.putExtra("naam", prefs.getString("naam", "राम"));
        intent.putExtra("interval", prefs.getInt("interval", 10));
        intent.putExtra("dismiss", prefs.getInt("dismiss", 5));
        intent.putExtra("vibration", prefs.getBoolean("vibration", true));
        intent.putExtra("sound", prefs.getBoolean("sound", true));
        intent.putExtra("style", style);
        // the day's first naam comes at the start time itself, not an interval later
        intent.putExtra("first_now", true);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }
            return true;
        } catch (Exception e) {
            Log.e(TAG, "Could not start reminders", e);
            return false;
        }
    }

    /**
     * Reminders off, as Stop does. Through the service when it's alive; if it
     * isn't, undo what it left armed directly — the reminder alarm, its restart
     * alarm, the watchdog and the flag that would revive it.
     */
    private static void stopNow(Context ctx) {
        SharedPreferences prefs = prefs(ctx);
        if (OverlayService.SERVICE_ALIVE) {
            try {
                Intent intent = new Intent(ctx, OverlayService.class);
                intent.setAction("STOP");
                ctx.startService(intent);
                return;
            } catch (Exception e) {
                Log.w(TAG, "Could not reach the service; stopping its alarms directly", e);
            }
        }
        if (!prefs.getBoolean("reminders_running", false)) return;
        cancelReminderAlarm(ctx, 0);    // the reminder chain
        cancelReminderAlarm(ctx, 99);   // OverlayService.scheduleServiceRestart()
        try {
            WorkManager.getInstance(ctx).cancelUniqueWork(OverlayService.WATCHDOG_WORK_NAME);
        } catch (Exception ignored) { }
        prefs.edit()
            .putBoolean("reminders_running", false)
            .remove("next_alarm_time")
            .remove("last_alarm_fired")
            .apply();
    }

    /** Same intent and request code as OverlayService arms them with — extras don't matter to the match. */
    private static void cancelReminderAlarm(Context ctx, int requestCode) {
        Intent intent = new Intent(ctx, AlarmReceiver.class);
        intent.setAction(AlarmReceiver.ACTION_ALARM_TRIGGER);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, requestCode, intent,
            PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (pi == null) return;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am != null) am.cancel(pi);
        pi.cancel();
    }

    /** Arm both edges at their next times. */
    private static void arm(Context ctx) {
        SharedPreferences prefs = prefs(ctx);
        long now = System.currentTimeMillis();
        set(ctx, ACTION_START, RC_START, next(prefs.getInt(START_MIN, DEFAULT_START), now));
        set(ctx, ACTION_STOP, RC_STOP, next(prefs.getInt(END_MIN, DEFAULT_END), now));
    }

    private static void cancel(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        String[] actions = { ACTION_START, ACTION_STOP };
        int[] codes = { RC_START, RC_STOP };
        for (int i = 0; i < actions.length; i++) {
            PendingIntent pi = edge(ctx, actions[i], codes[i], PendingIntent.FLAG_NO_CREATE);
            if (pi == null) continue;
            if (am != null) am.cancel(pi);
            pi.cancel();
        }
    }

    private static PendingIntent edge(Context ctx, String action, int requestCode, int flags) {
        Intent intent = new Intent(ctx, DailySchedule.class);
        intent.setAction(action);
        return PendingIntent.getBroadcast(ctx, requestCode, intent, flags | PendingIntent.FLAG_IMMUTABLE);
    }

    /**
     * Exact, and allowed while the phone dozes — but not an alarm clock: that would
     * put an alarm in the status bar and on the lock screen all night, as if the
     * app had set one to ring.
     */
    private static void set(Context ctx, String action, int requestCode, long at) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = edge(ctx, action, requestCode, PendingIntent.FLAG_UPDATE_CURRENT);
        try {
            boolean exact = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) exact = am.canScheduleExactAlarms();
            if (exact && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else if (exact) {
                am.setExact(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (SecurityException e) {
            // exact alarms refused after all: a little late beats never
            Log.w(TAG, "Exact alarm refused, arming an inexact one", e);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, at, pi);
            }
        }
        Log.d(TAG, "Armed " + action + " for " + at);
    }

    /** Whether a reminder in this style can appear: popups need "Display over other apps". */
    private static boolean canShow(Context ctx, String style) {
        return "notify".equals(style)
            || Build.VERSION.SDK_INT < Build.VERSION_CODES.M
            || Settings.canDrawOverlays(ctx);
    }

    private static int clampMinute(int minute) {
        return Math.max(0, Math.min(24 * 60 - 1, minute));
    }

    /** The last time at or before now that the clock read this minute of the day. */
    static long latest(int minuteOfDay, long now) {
        Calendar c = at(minuteOfDay, now);
        if (c.getTimeInMillis() > now) c.add(Calendar.DAY_OF_YEAR, -1);
        return c.getTimeInMillis();
    }

    /** The next time after now that the clock reads this minute of the day. */
    static long next(int minuteOfDay, long now) {
        Calendar c = at(minuteOfDay, now);
        if (c.getTimeInMillis() <= now) c.add(Calendar.DAY_OF_YEAR, 1);
        return c.getTimeInMillis();
    }

    private static Calendar at(int minuteOfDay, long now) {
        Calendar c = Calendar.getInstance();
        c.setTimeInMillis(now);
        c.set(Calendar.HOUR_OF_DAY, minuteOfDay / 60);
        c.set(Calendar.MINUTE, minuteOfDay % 60);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c;
    }
}
