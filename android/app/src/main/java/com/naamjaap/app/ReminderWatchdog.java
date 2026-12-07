package com.naamjaap.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/**
 * WorkManager-based watchdog that periodically verifies the alarm chain is alive.
 * 
 * WorkManager is managed by the Android OS itself and survives:
 * - Process death
 * - Doze mode
 * - App force stops (on some devices)
 * - Battery optimization
 * 
 * It runs every ~15 minutes (minimum WorkManager interval) and checks if:
 * 1. Reminders should be running
 * 2. The last alarm fired within a reasonable window
 * 3. The next alarm is properly scheduled
 * 
 * If the alarm chain appears broken, it re-schedules the next alarm.
 */
public class ReminderWatchdog extends Worker {
    private static final String TAG = "ReminderWatchdog";

    public ReminderWatchdog(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Log.d(TAG, "Watchdog running - checking alarm chain health");
        
        SharedPreferences prefs = getApplicationContext()
            .getSharedPreferences(OverlayService.PREFS_NAME, Context.MODE_PRIVATE);
        
        boolean shouldBeRunning = prefs.getBoolean("reminders_running", false);
        
        if (!shouldBeRunning) {
            Log.d(TAG, "Reminders not active, watchdog doing nothing");
            return Result.success();
        }

        // the daily schedule's stop alarm lost (a force stop wipes alarms): stop
        // within this check rather than running all night
        try {
            DailySchedule.restore(getApplicationContext());
            if (!prefs.getBoolean("reminders_running", false)) return Result.success();
        } catch (Exception e) {
            Log.e(TAG, "Daily schedule check failed", e);
        }
        
        long lastAlarmFired = prefs.getLong("last_alarm_fired", 0);
        long nextAlarmTime = prefs.getLong("next_alarm_time", 0);
        int intervalMinutes = prefs.getInt("interval", 10);
        long now = System.currentTimeMillis();
        
        // Check if the alarm chain might be broken:
        // If the next alarm time has passed AND we haven't had a recent alarm fire,
        // the chain is likely broken and needs to be re-established
        long gracePeriodMs = 5 * 60 * 1000L; // 5 minute grace period
        boolean chainBroken = false;
        
        if (nextAlarmTime > 0 && now > nextAlarmTime + gracePeriodMs) {
            // The scheduled alarm time has passed by more than 5 minutes
            // and the alarm chain hasn't been refreshed
            Log.w(TAG, "ALARM CHAIN BROKEN! Next alarm was at " + nextAlarmTime 
                + " but it's now " + now + " (overdue by " + ((now - nextAlarmTime) / 1000) + "s)");
            chainBroken = true;
        }
        
        if (lastAlarmFired > 0) {
            long timeSinceLastAlarm = now - lastAlarmFired;
            long expectedInterval = intervalMinutes * 60 * 1000L;
            // If more than 2x the interval has passed since last alarm, something is wrong
            if (timeSinceLastAlarm > expectedInterval * 2 + gracePeriodMs) {
                Log.w(TAG, "ALARM OVERDUE! Last fired " + (timeSinceLastAlarm / 1000) 
                    + "s ago, expected every " + intervalMinutes + " min");
                chainBroken = true;
            }
        }
        
        if (chainBroken) {
            Log.w(TAG, "Re-establishing alarm chain from watchdog!");
            rescheduleAlarm(prefs);
        } else {
            Log.d(TAG, "Alarm chain healthy. Next alarm at " + nextAlarmTime 
                + " (in " + ((nextAlarmTime - now) / 1000) + "s)");
        }
        
        return Result.success();
    }
    
    private void rescheduleAlarm(SharedPreferences prefs) {
        Context context = getApplicationContext();
        
        String naam = prefs.getString("naam", "राम");
        int dismiss = prefs.getInt("dismiss", 5);
        boolean vibration = prefs.getBoolean("vibration", true);
        boolean sound = prefs.getBoolean("sound", true);
        int interval = prefs.getInt("interval", 10);
        
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        
        // Schedule alarm for 30 seconds from now (give it a moment)
        long triggerTime = System.currentTimeMillis() + 30 * 1000L;
        
        Intent intent = new Intent(context, AlarmReceiver.class);
        intent.setAction(AlarmReceiver.ACTION_ALARM_TRIGGER);
        intent.putExtra("naam", naam);
        intent.putExtra("dismiss", dismiss);
        intent.putExtra("vibration", vibration);
        intent.putExtra("sound", sound);
        intent.putExtra("interval", interval);
        // without this the recovered alarm carries no style and the popup silently
        // reverts to whisper
        intent.putExtra("style", prefs.getString("style", "whisper"));
        
        PendingIntent alarmPendingIntent = PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        
        try {
            // Use AlarmClock for maximum reliability
            Intent showIntent = new Intent(context, MainActivity.class);
            PendingIntent showPendingIntent = PendingIntent.getActivity(context, 4, showIntent,
                PendingIntent.FLAG_IMMUTABLE);
            AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(triggerTime, showPendingIntent);
            alarmManager.setAlarmClock(info, alarmPendingIntent);
            
            // Update next alarm time in prefs
            prefs.edit().putLong("next_alarm_time", triggerTime).apply();
            
            Log.d(TAG, "Alarm re-scheduled by watchdog, will fire in 30 seconds");
        } catch (Exception e) {
            Log.e(TAG, "Error re-scheduling alarm from watchdog", e);
            // Last resort fallback
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerTime, alarmPendingIntent);
                } else {
                    alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerTime, alarmPendingIntent);
                }
                prefs.edit().putLong("next_alarm_time", triggerTime).apply();
            } catch (Exception e2) {
                Log.e(TAG, "Watchdog fallback also failed", e2);
            }
        }
    }
}
