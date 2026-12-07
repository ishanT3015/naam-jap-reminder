package com.naamjaap.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.animation.Animator;
import android.animation.ValueAnimator;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.animation.AccelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.TextView;
import androidx.core.app.NotificationCompat;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import java.io.File;

public class OverlayService extends Service {
    private static final String TAG = "OverlayService";
    private static final String CHANNEL_ID = "NaamJaapOverlay";
    private static final int NOTIFICATION_ID = 1001;
    public static final String PREFS_NAME = "NaamJaapPrefs";
    public static final String WATCHDOG_WORK_NAME = "NaamJaapWatchdog";
    
    private WindowManager windowManager;
    private View overlayView;
    private Handler handler;
    private AlarmManager alarmManager;
    
    private String currentNaam = "राम";
    private int intervalMinutes = 10;
    private int dismissSeconds = 5;
    // How long this popup actually stays: the "Show for" time, stretched to
    // fit the naam's audio so a long custom naam is never cut off mid-word.
    // Capped, so an hour-long MP3 can't pin a popup to the screen.
    private static final long MAX_SHOW_MS = 30_000L;
    private long showMs = 5_000L;
    // the showing popup's own close timer: a new popup cancels the old one's,
    // so an earlier popup's timer can't close the next one early
    private Runnable dismissRunnable;
    private boolean vibrationEnabled = true;
    private boolean soundEnabled = true;
    /** whisper | unfurl | bloom | thread — all anchored to the top edge */
    private String overlayStyle = "whisper";
    private boolean isRunning = false;
    private boolean isBeingDestroyed = false;

    /**
     * True only while this service object is alive in this process. If the OS
     * kills the app (which aggressive OEM battery managers do), the process
     * dies and this resets to false — which is exactly the signal the UI needs
     * to stop claiming reminders are running.
     */
    public static volatile boolean SERVICE_ALIVE = false;
    private MediaPlayer mediaPlayer;
    private AudioFocusRequest audioFocusRequest;
    
    // Heartbeat: checks alarm chain every 2 minutes (way faster than WorkManager's 15 min).
    // It only ticks while the CPU is awake — deliberately: there is no wake lock held
    // between reminders. setAlarmClock() wakes the device for every reminder by
    // itself, and AlarmReceiver / showOverlay() hold short timed locks for the work.
    // A lock held for the whole session kept the CPU from ever sleeping, all day.
    private static final long HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000L; // 2 minutes
    private Runnable heartbeatRunnable;

    @Override
    public void onCreate() {
        super.onCreate();
        SERVICE_ALIVE = true;
        Log.d(TAG, "OverlayService created");
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        alarmManager = (AlarmManager) getSystemService(ALARM_SERVICE);
        handler = new Handler(Looper.getMainLooper());
        
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            // Service restarted by system after being killed, restore from prefs
            Log.d(TAG, "Service restarted with null intent - restoring from prefs");
            restoreFromPrefs();
            if (isRunning) {
                startForegroundService();
                resumeAlarmSchedule();
                startHeartbeat();
                startWatchdog();
                Log.d(TAG, "Successfully restored reminders after system restart");
            }
            return START_STICKY;
        }
        
        String action = intent.getAction();
        Log.d(TAG, "onStartCommand action: " + action);
        
        if ("START".equals(action)) {
            // A START arriving while we are already running is a restart artefact,
            // not the user pressing the button — the button reads "Stop" at that
            // point. Treat it as a resume so it cannot shunt the pending reminder
            // a fresh interval into the future.
            boolean alreadyRunning = isRunning;
            currentNaam = intent.getStringExtra("naam");
            if (currentNaam == null) currentNaam = "राम";
            intervalMinutes = intent.getIntExtra("interval", 10);
            dismissSeconds = intent.getIntExtra("dismiss", 5);
            vibrationEnabled = intent.getBooleanExtra("vibration", true);
            soundEnabled = intent.getBooleanExtra("sound", true);
            overlayStyle = intent.getStringExtra("style") != null ? intent.getStringExtra("style") : overlayStyle;
            
            startForegroundService();
            startReminders(alreadyRunning);
            // the daily schedule's start: the day's first naam now, the rest an interval apart
            if (!alreadyRunning && intent.getBooleanExtra("first_now", false)) {
                showOverlay(true);
            }

        } else if ("RESTART".equals(action)) {
            // Revived by our own restart alarm after the system killed us. Pick the
            // existing schedule back up rather than calling startReminders(), which
            // would reset the countdown to a fresh interval.
            restoreFromPrefs();
            if (isRunning) {
                startForegroundService();
                resumeAlarmSchedule();
                startHeartbeat();
                startWatchdog();
                Log.d(TAG, "Reminders resumed after service restart");
            } else {
                // Sent with startForegroundService(), so Android insists on
                // startForeground() even with nothing to resume (a Stop got here
                // first) — skipping it crashes the app. Satisfy it, then go.
                isBeingDestroyed = true;
                startForegroundService();
                stopForeground(true);
                stopSelf();
            }

        } else if ("STOP".equals(action)) {
            // the user's Stop (app or notification), not the daily schedule's:
            // it stands over any schedule edge already past
            if (intent.getBooleanExtra("manual", false)) DailySchedule.noteManual(this);
            isBeingDestroyed = true; // Mark as intentional stop
            stopReminders();
            stopWatchdog();
            stopForeground(true);
            stopSelf();
            
        } else if ("SHOW_NOW".equals(action)) {
            currentNaam = intent.getStringExtra("naam");
            if (currentNaam == null) currentNaam = "राम";
            dismissSeconds = intent.getIntExtra("dismiss", 5);
            vibrationEnabled = intent.getBooleanExtra("vibration", true);
            soundEnabled = intent.getBooleanExtra("sound", true);
            overlayStyle = intent.getStringExtra("style") != null ? intent.getStringExtra("style") : overlayStyle;

            // Ensure foreground before showing overlay
            if (!isRunning) {
                startForegroundService();
            }
            // a preview (Start's first popup, Test reminder from the welcome
            // flow) shows the real thing but isn't a jap the user did
            showOverlay(!intent.getBooleanExtra("preview", false));

            // With reminders off, the service came up only to draw this popup.
            // Take it back down once the popup has gone — otherwise its ongoing
            // "Reminder Active" notification stays, claiming reminders are on.
            // Prefs are checked too, so this can never stop real reminders.
            if (!isRunning) {
                handler.postDelayed(() -> {
                    boolean meantToRun = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                        .getBoolean("reminders_running", false);
                    if (!isRunning && !meantToRun) {
                        isBeingDestroyed = true;
                        stopForeground(true);
                        stopSelf();
                    }
                }, showMs + 1500);
            }

        } else if ("UPDATE".equals(action)) {
            // A fresh instance (the system had killed the service) knows nothing
            // yet: read the saved state first. Otherwise saveToPrefs() below writes
            // reminders_running=false, every safety net then treats reminders as
            // stopped by the user, and they stay off until Start is pressed again.
            boolean revived = false;
            if (!isRunning) {
                restoreFromPrefs();
                revived = isRunning;
            }

            int newInterval = intent.getIntExtra("interval", intervalMinutes);
            boolean intervalChanged = newInterval != intervalMinutes;

            currentNaam = intent.getStringExtra("naam");
            if (currentNaam == null) currentNaam = "राम";
            intervalMinutes = newInterval;
            dismissSeconds = intent.getIntExtra("dismiss", 5);
            vibrationEnabled = intent.getBooleanExtra("vibration", true);
            soundEnabled = intent.getBooleanExtra("sound", true);
            overlayStyle = intent.getStringExtra("style") != null ? intent.getStringExtra("style") : overlayStyle;

            // Save new settings
            saveToPrefs();

            if (revived) {
                // Back in the foreground with the new settings, and the in-process
                // safety nets that died with the old instance running again
                try {
                    startForegroundService();
                } catch (Exception e) {
                    // the re-armed alarm below still brings the service back
                    Log.e(TAG, "UPDATE: could not go foreground after revive", e);
                }
                startHeartbeat();
                startWatchdog();
                Log.w(TAG, "UPDATE reached a fresh instance; reminders resumed");
            } else {
                // Update foreground notification with new interval
                updateForegroundNotification();
            }

            // Only re-arm when the interval itself changed. Rescheduling on every
            // naam/style/sound/duration tweak pushed the next reminder a full
            // interval into the future, so anyone adjusting settings while running
            // never received one — and the in-app countdown, which is driven
            // separately, kept ticking to zero as if it were still due.
            if (isRunning && intervalChanged) {
                cancelAlarm();
                scheduleNextAlarm();
            } else if (revived) {
                // Re-arm the pending due time with the new naam, interval and style
                // packed in, or fire one that came due while we were dead. Left
                // alone, the old alarm would fire with the old extras, and
                // ALARM_TRIGGERED would save the old interval back over the new one.
                resumeAlarmSchedule();
            } else if (isRunning) {
                // Same time, new contents. The pending alarm carries the naam,
                // style and sound it was armed with, and ALARM_TRIGGERED applies
                // those — so a naam or style changed while running never showed
                // up. Re-arming at the existing due time repacks it.
                long due = getSharedPreferences(PREFS_NAME, MODE_PRIVATE).getLong("next_alarm_time", 0);
                if (due > System.currentTimeMillis()) scheduleAlarmAt(due);
            }

        } else if ("ALARM_TRIGGERED".equals(action)) {
            // Called from AlarmReceiver
            currentNaam = intent.getStringExtra("naam");
            if (currentNaam == null) currentNaam = "राम";
            dismissSeconds = intent.getIntExtra("dismiss", 5);
            vibrationEnabled = intent.getBooleanExtra("vibration", true);
            soundEnabled = intent.getBooleanExtra("sound", true);
            overlayStyle = intent.getStringExtra("style") != null ? intent.getStringExtra("style") : overlayStyle;
            intervalMinutes = intent.getIntExtra("interval", 10);
            
            // Ensure foreground service is running. Reaching here with isRunning
            // false means the process had died and this alarm revived it — so the
            // in-process heartbeat died with it and has to be restarted too.
            if (!isRunning) {
                isRunning = true;
                startForegroundService();
                saveToPrefs();
                startHeartbeat();
                startWatchdog();
            }
            
            // Show the overlay
            showOverlay(true);
            
            // Schedule next alarm
            scheduleNextAlarm();
            
            // Record that the alarm fired successfully
            recordAlarmFired();
        }
        
        return START_STICKY;
    }

    private void saveToPrefs() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit()
            .putBoolean("reminders_running", isRunning)
            .putString("naam", currentNaam)
            .putInt("interval", intervalMinutes)
            .putInt("dismiss", dismissSeconds)
            .putBoolean("vibration", vibrationEnabled)
            .putBoolean("sound", soundEnabled)
            .putString("style", overlayStyle)
            .apply();
        Log.d(TAG, "Saved to prefs: running=" + isRunning + ", naam=" + currentNaam);
    }
    
    private void restoreFromPrefs() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        isRunning = prefs.getBoolean("reminders_running", false);
        currentNaam = prefs.getString("naam", "राम");
        intervalMinutes = prefs.getInt("interval", 10);
        dismissSeconds = prefs.getInt("dismiss", 5);
        vibrationEnabled = prefs.getBoolean("vibration", true);
        soundEnabled = prefs.getBoolean("sound", true);
        overlayStyle = prefs.getString("style", "whisper");
        Log.d(TAG, "Restored from prefs: running=" + isRunning + ", naam=" + currentNaam);
    }
    
    private void recordAlarmFired() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit()
            .putLong("last_alarm_fired", System.currentTimeMillis())
            .apply();
    }

    private void startForegroundService() {
        Intent notificationIntent = new Intent(this, MainActivity.class);
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, 
            notificationIntent, PendingIntent.FLAG_IMMUTABLE);

        // Stop action
        Intent stopIntent = new Intent(this, OverlayService.class);
        stopIntent.setAction("STOP");
        stopIntent.putExtra("manual", true);
        // UPDATE_CURRENT: a Stop armed by an older build carries no "manual"
        PendingIntent stopPendingIntent = PendingIntent.getService(this, 1, 
            stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Naam Jap चालू है")
            .setContentText(currentNaam + " · हर " + intervalMinutes + " मिनट")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setColor(0xFFFF6B00)   // the app's saffron, on the header and actions
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopPendingIntent)
            .build();

        startForeground(NOTIFICATION_ID, notification);
        Log.d(TAG, "Foreground service started");
    }
    
    private void updateForegroundNotification() {
        Intent notificationIntent = new Intent(this, MainActivity.class);
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, 
            notificationIntent, PendingIntent.FLAG_IMMUTABLE);

        Intent stopIntent = new Intent(this, OverlayService.class);
        stopIntent.setAction("STOP");
        stopIntent.putExtra("manual", true);
        // UPDATE_CURRENT: a Stop armed by an older build carries no "manual"
        PendingIntent stopPendingIntent = PendingIntent.getService(this, 1, 
            stopIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Naam Jap चालू है")
            .setContentText(currentNaam + " · हर " + intervalMinutes + " मिनट")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setColor(0xFFFF6B00)   // the app's saffron, on the header and actions
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopPendingIntent)
            .build();

        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.notify(NOTIFICATION_ID, notification);
        }
    }
    
    /**
     * @param resume keep the pending due time instead of starting a fresh interval.
     *               Set when this START is a restart artefact rather than the user
     *               actually pressing the button.
     */
    private void startReminders(boolean resume) {
        isRunning = true;
        isBeingDestroyed = false;
        saveToPrefs();

        // Schedule first alarm. A fresh Start is always one full interval from
        // now — scheduleNextAlarm() could chain off a due time left over from the
        // previous session and fire early, out of step with the app's countdown.
        if (resume) {
            resumeAlarmSchedule();
        } else {
            scheduleAlarmAt(System.currentTimeMillis() + intervalMinutes * 60 * 1000L);
        }

        // Start the heartbeat (fast, in-process alarm chain monitor)
        startHeartbeat();

        // Start the watchdog (slow, OS-managed backup monitor)
        startWatchdog();

        Log.d(TAG, "Reminders " + (resume ? "resumed" : "started")
            + " with AlarmManager, interval: " + intervalMinutes + " min");
    }
    
    /**
     * Uses setAlarmClock() which is the HIGHEST PRIORITY alarm type in Android.
     * Unlike setExactAndAllowWhileIdle() which can be deferred/rate-limited,
     * setAlarmClock() is NEVER deferred even in Doze mode because Android
     * treats it like a real user-facing alarm clock.
     */
    /**
     * Counts from when the last reminder was *due*, not from now. Scheduling from
     * now folds the overlay's draw time into every cycle, so reminders slide later
     * and later — measured at ~10s an hour on a 1-minute interval.
     *
     * Only chains when the previous due time has just passed. If it is still in the
     * future (the interval was changed, or we are re-arming) it would push the next
     * reminder out by up to two periods, so those cases start a fresh count.
     */
    private void scheduleNextAlarm() {
        long period = intervalMinutes * 60 * 1000L;
        long now = System.currentTimeMillis();
        long lastDue = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .getLong("next_alarm_time", 0);

        boolean justFired = lastDue > 0 && lastDue <= now && (now - lastDue) < period;
        scheduleAlarmAt(justFired ? lastDue + period : now + period);
    }

    /**
     * Re-arm the time we were already counting down to, instead of starting a
     * fresh interval. Every recovery path used to call scheduleNextAlarm(), which
     * pushed the due time a full interval forward — so on a phone that kills the
     * service every few minutes the reminder was perpetually rescheduled and never
     * arrived. Neither safety net could catch it: a just-rescheduled alarm always
     * looks healthy, so nothing was ever "overdue".
     */
    private void resumeAlarmSchedule() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        long due = prefs.getLong("next_alarm_time", 0);
        long now = System.currentTimeMillis();
        if (due <= 0 || due <= now) {
            // never armed, or we were dead when it came due — fire shortly and let
            // the normal cadence resume from there
            scheduleAlarmAt(now + 5000L);
        } else {
            scheduleAlarmAt(due);
        }
    }

    private void scheduleAlarmAt(long triggerTime) {
        // Store the expected next trigger time for watchdog verification
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putLong("next_alarm_time", triggerTime).apply();
        
        // Use the static AlarmReceiver
        Intent intent = new Intent(this, AlarmReceiver.class);
        intent.setAction(AlarmReceiver.ACTION_ALARM_TRIGGER);
        intent.putExtra("naam", currentNaam);
        intent.putExtra("dismiss", dismissSeconds);
        intent.putExtra("vibration", vibrationEnabled);
        intent.putExtra("sound", soundEnabled);
        intent.putExtra("style", overlayStyle);
        intent.putExtra("interval", intervalMinutes);

        PendingIntent alarmPendingIntent = PendingIntent.getBroadcast(this, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        
        // Intent for the alarm clock icon (opens the app when user taps the alarm indicator)
        Intent showIntent = new Intent(this, MainActivity.class);
        PendingIntent showPendingIntent = PendingIntent.getActivity(this, 2, showIntent,
            PendingIntent.FLAG_IMMUTABLE);
        
        try {
            // PRIMARY: Use setAlarmClock - the NUCLEAR option
            // This is NEVER deferred by Doze mode. Android treats it like a real alarm clock.
            // It shows a small alarm icon in the status bar which is actually a bonus for our users.
            AlarmManager.AlarmClockInfo alarmClockInfo = new AlarmManager.AlarmClockInfo(
                triggerTime, showPendingIntent
            );
            alarmManager.setAlarmClock(alarmClockInfo, alarmPendingIntent);
            Log.d(TAG, "Scheduled ALARM_CLOCK (highest priority) in " + intervalMinutes + " minutes");
        } catch (SecurityException e) {
            Log.e(TAG, "SecurityException with setAlarmClock, falling back", e);
            // Fallback chain
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    if (alarmManager.canScheduleExactAlarms()) {
                        alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerTime, alarmPendingIntent);
                    } else {
                        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerTime, alarmPendingIntent);
                    }
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerTime, alarmPendingIntent);
                } else {
                    alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerTime, alarmPendingIntent);
                }
            } catch (Exception e2) {
                Log.e(TAG, "All alarm scheduling failed, using inexact", e2);
                alarmManager.set(AlarmManager.RTC_WAKEUP, triggerTime, alarmPendingIntent);
            }
        }
        
        Log.d(TAG, "Next alarm scheduled in " + intervalMinutes + " minutes at " + triggerTime);
    }
    
    private void cancelAlarm() {
        Intent intent = new Intent(this, AlarmReceiver.class);
        intent.setAction(AlarmReceiver.ACTION_ALARM_TRIGGER);
        PendingIntent alarmPendingIntent = PendingIntent.getBroadcast(this, 0, intent, 
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        alarmManager.cancel(alarmPendingIntent);
        Log.d(TAG, "Alarm cancelled");
    }

    private void stopReminders() {
        isRunning = false;
        cancelAlarm();
        saveToPrefs();
        removeOverlay();
        
        // Stop heartbeat
        stopHeartbeat();

        // Clear alarm tracking
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit()
            .remove("next_alarm_time")
            .remove("last_alarm_fired")
            .apply();
        
        Log.d(TAG, "Reminders stopped");
    }
    
    /**
     * Starts a periodic WorkManager job that acts as a watchdog.
     * If the alarm chain somehow breaks, this will detect it and restart it.
     * WorkManager is managed by the OS itself, so it survives process death.
     */
    private void startWatchdog() {
        try {
            PeriodicWorkRequest watchdogRequest = new PeriodicWorkRequest.Builder(
                ReminderWatchdog.class,
                15, TimeUnit.MINUTES  // Minimum allowed periodic interval
            )
            .build();
            
            WorkManager.getInstance(this).enqueueUniquePeriodicWork(
                WATCHDOG_WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                watchdogRequest
            );
            Log.d(TAG, "Watchdog started");
        } catch (Exception e) {
            Log.e(TAG, "Error starting watchdog", e);
        }
    }
    
    private void stopWatchdog() {
        try {
            WorkManager.getInstance(this).cancelUniqueWork(WATCHDOG_WORK_NAME);
            Log.d(TAG, "Watchdog stopped");
        } catch (Exception e) {
            Log.e(TAG, "Error stopping watchdog", e);
        }
    }
    
    /**
     * In-process heartbeat that runs every 2 minutes.
     * This is MUCH faster than the WorkManager watchdog (15 min minimum).
     * If the alarm chain is broken, this will catch it within 2 minutes.
     */
    private void startHeartbeat() {
        stopHeartbeat(); // Clear any existing
        
        heartbeatRunnable = new Runnable() {
            @Override
            public void run() {
                if (!isRunning) return;
                
                Log.d(TAG, "Heartbeat: checking alarm chain...");
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
                long nextAlarmTime = prefs.getLong("next_alarm_time", 0);
                long now = System.currentTimeMillis();
                
                // Overdue by more than a minute: deliver the missed reminder now.
                // This used to call scheduleNextAlarm(), which treats an overdue
                // due-time as "just fired" and arms the *following* one — so the
                // missed reminder was skipped and the user waited a whole extra
                // interval. resumeAlarmSchedule() fires an overdue one in 5s.
                if (nextAlarmTime > 0 && now > nextAlarmTime + 60 * 1000L) {
                    Log.w(TAG, "HEARTBEAT: Alarm overdue by " + ((now - nextAlarmTime) / 1000) + "s! Firing it now.");
                    resumeAlarmSchedule();
                } else if (nextAlarmTime == 0 && isRunning) {
                    Log.w(TAG, "HEARTBEAT: No alarm scheduled but should be running! Re-scheduling.");
                    scheduleNextAlarm();
                } else {
                    Log.d(TAG, "Heartbeat: alarm chain OK. Next in " + ((nextAlarmTime - now) / 1000) + "s");
                }
                
                // Re-schedule heartbeat
                handler.postDelayed(this, HEARTBEAT_INTERVAL_MS);
            }
        };
        
        handler.postDelayed(heartbeatRunnable, HEARTBEAT_INTERVAL_MS);
        Log.d(TAG, "Heartbeat started (every " + (HEARTBEAT_INTERVAL_MS / 1000) + "s)");
    }
    
    private void stopHeartbeat() {
        if (heartbeatRunnable != null) {
            handler.removeCallbacks(heartbeatRunnable);
            heartbeatRunnable = null;
        }
    }
    
    /** @param countIt false for previews — shown in full, but kept out of History. */
    private void showOverlay(boolean countIt) {
        // Notification style: a normal heads-up notification, no overlay at all
        if ("notify".equals(style())) {
            showNaamNotification(countIt);
            return;
        }

        // Check overlay permission
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && 
            !Settings.canDrawOverlays(this)) {
            Log.e(TAG, "No overlay permission!");
            return;
        }

        // Acquire a short wake lock just for showing the overlay
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock showLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK, "NaamJaap::ShowOverlayLock");
        // Covers the whole popup plus its exit, so the dismiss timer can't stall
        // with the CPU asleep — long enough for a popup stretched to its audio.
        // Auto-released, and freed early on dismiss.
        showLock.acquire(Math.max(15_000L, (soundEnabled ? MAX_SHOW_MS : dismissSeconds * 1000L) + 3_000L));

        try {
            // Remove existing overlay
            removeOverlay();
            showMs = dismissSeconds * 1000L;

            // Vibrate
            if (vibrationEnabled) {
                vibrate();
            }

            // Play naam sound if enabled (may stretch showMs to the clip's length)
            if (soundEnabled) {
                playNaamSound();
            }

            // Create overlay view programmatically
            overlayView = createOverlayView();

            // Window parameters
            int layoutFlag;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                layoutFlag = WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
            } else {
                layoutFlag = WindowManager.LayoutParams.TYPE_PHONE;
            }

            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                layoutFlag,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE |
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL |
                // the popup only shows the naam — every touch goes through to the
                // app underneath, so it never blocks what the user is doing
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE |
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN |
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED |
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON,
                PixelFormat.TRANSLUCENT
            );
            params.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            if (boxless()) {
                // The fade owns the top edge of the screen, so the window starts
                // there — under the status bar and around a notch. Starting lower
                // would put a hard line exactly where the fade is darkest.
                params.y = 0;
                params.flags |= WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    params.layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                }
            } else {
                params.y = 100; // Offset from top
            }

            windowManager.addView(overlayView, params);
            animateIn(overlayView);
            Log.d(TAG, "Overlay shown: " + currentNaam + " style=" + overlayStyle);
            
            // Track this chant for history
            if (countIt) trackChant();
            
            // Auto dismiss — after the "Show for" time, or once the naam has
            // finished if its audio runs longer
            if (dismissRunnable != null) handler.removeCallbacks(dismissRunnable);
            dismissRunnable = () -> {
                dismissRunnable = null;
                removeOverlay();
                // Release wake lock after overlay is dismissed
                if (showLock.isHeld()) {
                    showLock.release();
                }
            };
            handler.postDelayed(dismissRunnable, showMs);
            
        } catch (Exception e) {
            Log.e(TAG, "Error showing overlay", e);
            if (showLock.isHeld()) {
                showLock.release();
            }
        }
    }

    /* ---- palette, matching the app's iOS neutrals ---- */
    private static final int C_SURFACE = Color.parseColor("#FFFFFF");
    private static final int C_LINE    = Color.parseColor("#E5E5EA");
    private static final int C_INK     = Color.parseColor("#000000");
    private static final int C_ACCENT  = Color.parseColor("#FF6B00");

    private int dp(float v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    /**
     * Whisper is a cream pill. Veil, Ember and Aurora have no container at all:
     * NaamStageView paints them edge to edge across the top of the screen.
     * Built by hand rather than inflated so the service carries no layout
     * resources.
     */
    private View createOverlayView() {
        android.widget.FrameLayout wrapper = new android.widget.FrameLayout(this);

        if (boxless()) {
            float safe = statusBarPx();
            NaamStageView stage = new NaamStageView(this, style(), currentNaam, naamFace(), safe);
            stage.setTag("fx-stage");
            wrapper.addView(stage, new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                NaamStageView.heightFor(safe, getResources().getDisplayMetrics().density)));
        } else {
            android.widget.FrameLayout.LayoutParams lp = new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
                android.widget.FrameLayout.LayoutParams.WRAP_CONTENT
            );
            lp.gravity = Gravity.CENTER_HORIZONTAL | Gravity.TOP;
            wrapper.addView(buildWhisper(), lp);
        }

        // no tap-to-dismiss: the window passes touches through (FLAG_NOT_TOUCHABLE)
        // and fades on its own timer
        return wrapper;
    }

    /**
     * The active style. Names from retired sets map onto their nearest
     * replacement (matches app.js), and anything unknown falls back to Whisper —
     * a stale prefs value must never stop a reminder from drawing.
     */
    private String style() {
        String s = overlayStyle == null ? "whisper" : overlayStyle;
        switch (s) {
            case "veil": case "ember": case "aurora": case "notify":
                return s;
            case "cascade": case "letters":
                return "veil";
            case "bloom": case "glow": case "gold":
                return "ember";
            case "rainbow":
                return "aurora";
            default:
                return "whisper";
        }
    }

    /** The styles drawn edge to edge rather than in a pill. */
    private boolean boxless() {
        String s = style();
        return !"whisper".equals(s) && !"notify".equals(s);
    }

    private static final String NAAM_CHANNEL_ID = "NaamJaapNaam";
    private static final int NAAM_NOTIFICATION_ID = 1002;

    /**
     * Notification style: the naam as a heads-up notification instead of an
     * overlay. Sound and vibration come from the app (same as the popups), so
     * the channel itself is silent. Gone after the "Show for" time.
     */
    private void showNaamNotification(boolean countIt) {
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && nm.getNotificationChannel(NAAM_CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                    NAAM_CHANNEL_ID, "Naam reminders", NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("The naam itself, when the Notification style is chosen");
                ch.setSound(null, null);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }

            showMs = dismissSeconds * 1000L;
            if (vibrationEnabled) vibrate();
            if (soundEnabled) playNaamSound();   // may stretch showMs to the clip

            PendingIntent open = PendingIntent.getActivity(this, 2,
                new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
            Notification n = new NotificationCompat.Builder(this, NAAM_CHANNEL_ID)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setColor(0xFFFF6B00)   // the app's saffron, on the header and actions
                .setContentTitle(currentNaam)
                .setContentText("नाम जप")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .setAutoCancel(true)
                .setContentIntent(open)
                .setTimeoutAfter(showMs)
                .build();
            nm.notify(NAAM_NOTIFICATION_ID, n);
            handler.postDelayed(() -> {
                nm.cancel(NAAM_NOTIFICATION_ID);
                stopNaamSound();
            }, showMs);

            if (countIt) trackChant();
        } catch (Exception e) {
            Log.e(TAG, "Error showing naam notification", e);
        }
    }

    private float statusBarPx() {
        int id = getResources().getIdentifier("status_bar_height", "dimen", "android");
        return id > 0 ? getResources().getDimensionPixelSize(id) : dp(24);
    }

    private Typeface naamTypeface;

    /**
     * Rozha One — the display face the app uses for the naam on Home. Loaded
     * once; if it can't be read for any reason the system serif stands in, so a
     * font problem can never cost a reminder.
     */
    private Typeface naamFace() {
        if (naamTypeface == null) {
            try {
                naamTypeface = androidx.core.content.res.ResourcesCompat.getFont(this, R.font.rozha_one);
            } catch (Exception e) {
                Log.w(TAG, "Rozha One unavailable, using serif", e);
            }
            if (naamTypeface == null) naamTypeface = Typeface.SERIF;
        }
        return naamTypeface;
    }

    /* ---- looping effects ----
       The boxless styles redraw every frame for as long as they're up. Their
       clock is registered here and cancelled once the popup is gone: an infinite
       animator left running keeps the detached view alive and redrawing. */
    private final java.util.ArrayList<Animator> fxLoops = new java.util.ArrayList<>();

    private void loop(Animator a) {
        fxLoops.add(a);
        a.start();
    }

    private void cancelFx() {
        for (Animator a : fxLoops) {
            try { a.cancel(); } catch (Exception ignored) { }
        }
        fxLoops.clear();
    }

    /* ---- Whisper ---- */

    /** Rounded rect with per-corner radii and a hairline border. */
    private GradientDrawable surface(float trTl, float br) {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.RECTANGLE);
        g.setColor(C_SURFACE);
        g.setStroke(dp(1), C_LINE);
        g.setCornerRadii(new float[]{ trTl, trTl, trTl, trTl, br, br, br, br });
        return g;
    }

    private TextView naamText(float sizeSp, int color) {
        TextView t = new TextView(this);
        t.setText(currentNaam);
        t.setTextSize(sizeSp);
        t.setTextColor(color);
        t.setMaxLines(2);
        t.setGravity(Gravity.CENTER);
        return t;
    }

    private View withMargins(View v, int m) {
        android.widget.FrameLayout holder = new android.widget.FrameLayout(this);
        android.widget.FrameLayout.LayoutParams lp = new android.widget.FrameLayout.LayoutParams(
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT,
            android.widget.FrameLayout.LayoutParams.WRAP_CONTENT
        );
        lp.setMargins(m, m, m, m);
        holder.addView(v, lp);
        return holder;
    }

    /** Whisper: slim cream pill, naam only. */
    private View buildWhisper() {
        android.widget.LinearLayout box = new android.widget.LinearLayout(this);
        box.setOrientation(android.widget.LinearLayout.HORIZONTAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(26), dp(12), dp(26), dp(14));
        box.setBackground(surface(dp(999), dp(999)));
        box.setElevation(dp(8));
        box.addView(naamText(26, C_INK));
        return withMargins(box, dp(14));
    }

    /* ---- motion ---- */

    private void animateIn(View v) {
        if (boxless()) {
            // the stage draws its own arrival from its first frame; it only
            // needs a clock to keep redrawing
            final View stage = v.findViewWithTag("fx-stage");
            if (stage == null) return;
            ValueAnimator clock = ValueAnimator.ofFloat(0f, 1f);
            clock.setDuration(1000);
            clock.setRepeatCount(ValueAnimator.INFINITE);
            clock.addUpdateListener(a -> stage.invalidate());
            loop(clock);
            return;
        }
        // Whisper: drop from above with a spring overshoot
        v.setAlpha(0f);
        v.setTranslationY(-dp(70));
        v.animate().alpha(1f).translationY(0f)
            .setDuration(620)
            .setInterpolator(new OvershootInterpolator(1.1f))
            .start();
    }

    /** Exit motion — lift and fade rather than blink out. */
    private void animateOutAndRemove(View v, Runnable done) {
        // This popup's clock keeps running through its own fade, then stops.
        // Taken as a snapshot: a new popup may start its clock before this
        // exit finishes, and that one must not be cancelled here.
        final java.util.ArrayList<Animator> mine = new java.util.ArrayList<>(fxLoops);
        fxLoops.clear();
        Runnable finish = () -> {
            for (Animator a : mine) {
                try { a.cancel(); } catch (Exception ignored) { }
            }
            done.run();
        };

        android.view.ViewPropertyAnimator a = v.animate().withEndAction(finish);
        if (boxless()) {
            a.translationY(-dp(10)).alpha(0f).setDuration(380)
                .setInterpolator(new DecelerateInterpolator());
        } else {
            a.translationY(-dp(26)).alpha(0f).setDuration(300)
                .setInterpolator(new AccelerateInterpolator());
        }
        a.start();
    }

    /**
     * Veil, Ember and Aurora. No card, no pill: the naam floats in Rozha One
     * over a fade that owns the top edge and dissolves to nothing, so it reads
     * on any app without ever drawing an edge.
     *
     * Mirrors PopupStage in app.js — same timings and proportions, in dp where
     * the web uses CSS px. Time is measured from the first frame drawn.
     */
    private static class NaamStageView extends View {
        private static final int[][] AURORA = {
            {255, 138, 61}, {255, 77, 141}, {139, 92, 246}, {59, 130, 246}, {34, 211, 238}
        };
        private static final int IVORY = Color.parseColor("#FBF5EA");

        private final String mode;
        private final String naam;
        private final float d;          // px per dp
        private final float safe;       // status bar height, px
        private final Paint text = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint mask = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint screen = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Rect bounds = new Rect();
        private final RectF layer = new RectF();
        private final java.util.Random rnd = new java.util.Random();
        private float tw, th, cx, cy, base;
        private long t0 = -1;
        /** Ember's light — see newMote() for the fields. */
        private float[][] motes;
        private final Paint stroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        /** Composites Aurora's light layer onto the fade. */
        private final Paint light = new Paint(Paint.ANTI_ALIAS_FLAG);

        NaamStageView(Context ctx, String mode, String naam, Typeface face, float safePx) {
            super(ctx);
            this.mode = mode;
            this.naam = naam == null ? "" : naam;
            this.safe = safePx;
            this.d = ctx.getResources().getDisplayMetrics().density;
            text.setTypeface(face);
            text.setTextAlign(Paint.Align.CENTER);
            mask.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
            stroke.setStyle(Paint.Style.STROKE);
            stroke.setStrokeCap(Paint.Cap.ROUND);
            // Screen blending makes light add up where it overlaps, the way real
            // light does. Only on the Skia renderer (API 26+); older GPU paths
            // simply alpha-blend, which looks a little flatter but still right.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                screen.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SCREEN));
                light.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SCREEN));
            }
        }

        /** Window height for this view: the status bar plus the stage itself. */
        static int heightFor(float safePx, float density) {
            return Math.round(safePx + 230 * density);
        }

        /** Fit the naam to the width, then centre its ink (not its line box) on cy. */
        @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
            float size = ("aurora".equals(mode) ? 46 : 48) * d;
            text.setTextSize(size);
            float maxW = w - 56 * d;
            float w0 = text.measureText(naam);
            if (w0 > maxW && w0 > 0) text.setTextSize(size * maxW / w0);
            tw = text.measureText(naam);
            text.getTextBounds(naam, 0, naam.length(), bounds);
            th = bounds.height();
            cx = w / 2f;
            cy = safe + 84 * d;
            base = cy - bounds.exactCenterY();
            if ("ember".equals(mode) && motes == null) {
                // 8 soft bokeh behind, 14 sparks in front, already mid-flight
                motes = new float[22][];
                for (int i = 0; i < motes.length; i++) {
                    motes[i] = i < 8
                        ? newMote(BOKEH, -rnd.nextFloat() * 5000)
                        : newMote(SPARK, -rnd.nextFloat() * 2500);
                }
            }
        }

        @Override protected void onDraw(Canvas c) {
            long now = android.os.SystemClock.uptimeMillis();
            if (t0 < 0) t0 = now;
            float t = now - t0;
            if ("veil".equals(mode)) drawVeil(c, t);
            else if ("ember".equals(mode)) drawEmber(c, t);
            else drawAurora(c, t);
        }

        private static float clamp01(float v) { return Math.max(0f, Math.min(1f, v)); }

        private static float easeOut(float v) {
            float k = 1f - clamp01(v);
            return 1f - k * k * k;
        }

        private static int argb(float a, int r, int g, int b) {
            return Color.argb(Math.round(255 * clamp01(a)), r, g, b);
        }

        /** Vertical fade that ends fully transparent, so there's never an edge. */
        private void fade(Canvas c, int r, int g, int b, float[] at, float[] alpha) {
            int[] cols = new int[at.length];
            for (int i = 0; i < at.length; i++) cols[i] = argb(alpha[i], r, g, b);
            fill.setShader(new LinearGradient(0, 0, 0, getHeight(), cols, at, Shader.TileMode.CLAMP));
            c.drawRect(0, 0, getWidth(), getHeight(), fill);
            fill.setShader(null);
        }

        /* ---- Veil: a dark fade drops from the top; a saffron brush writes the naam ---- */
        private void drawVeil(Canvas c, float t) {
            float a = easeOut(t / 450f);
            fade(c, 10, 8, 6, new float[]{ 0f, .38f, .62f, .82f, 1f },
                new float[]{ .92f * a, .82f * a, .48f * a, .16f * a, 0f });

            // written on left→right through a feathered mask, rising 5dp as it lands
            float p = easeOut((t - 200) / 1150f);
            float F = 34 * d;
            float rx = cx - tw / 2 - F + (tw + 2 * F) * p;
            layer.set(0, 0, getWidth(), getHeight());
            int save = c.saveLayer(layer, null);
            text.setShader(null);
            text.setColor(IVORY);
            c.drawText(naam, cx, base + 5 * d * (1 - p), text);
            mask.setShader(new LinearGradient(rx - F, 0, rx, 0,
                Color.BLACK, Color.TRANSPARENT, Shader.TileMode.CLAMP));
            c.drawRect(layer, mask);
            c.restoreToCount(save);

            // the brush: a saffron stroke riding the reveal edge, glowing as it goes
            if (p > 0 && p < 1) {
                float e = (float) Math.sin(Math.PI * p);
                float bx = rx - F * .5f;
                float r = 30 * d;
                fill.setShader(new RadialGradient(bx, cy, r,
                    argb(.45f * e, 255, 122, 30), argb(0, 255, 122, 30), Shader.TileMode.CLAMP));
                c.drawRect(bx - r, cy - r, bx + r, cy + r, fill);
                fill.setShader(null);
                fill.setColor(argb(.95f * e, 255, 140, 50));
                c.drawRect(bx - d, cy - th * .72f, bx + d, cy + th * .62f, fill);
            }

            // once written, a fine gold rule opens out beneath
            float q = easeOut((t - 1150) / 800f);
            if (q > 0) {
                float hw = 44 * d * q;
                float y = cy + th / 2 + 16 * d;
                fill.setShader(new LinearGradient(cx - hw, 0, cx + hw, 0,
                    new int[]{ argb(0, 217, 167, 67), argb(.95f, 236, 196, 110), argb(0, 217, 167, 67) },
                    null, Shader.TileMode.CLAMP));
                c.drawRect(cx - hw, y, cx + hw, y + d, fill);
                fill.setShader(null);
            }
        }

        private static float easeInOut(float v) {
            v = clamp01(v);
            if (v < .5f) return 4 * v * v * v;
            float k = -2 * v + 2;
            return 1 - k * k * k / 2;
        }

        /** Radial glow squashed into an ellipse: rx wide, ry tall, edgeless. */
        private void ellipse(Canvas c, float x, float y, float rx, float ry, int[] cols, float[] at) {
            if (rx <= 0 || ry <= 0) return;
            c.save();
            c.translate(x, y);
            c.scale(1f, ry / rx);
            fill.setShader(new RadialGradient(0, 0, rx, cols, at, Shader.TileMode.CLAMP));
            c.drawRect(-rx, -rx, rx, rx, fill);
            fill.setShader(null);
            c.restore();
        }

        /* ---- Ember: gilded naam, a cinematic flare, bokeh and sparks ---- */
        private void drawEmber(Canvas c, float t) {
            float a = easeOut(t / 700f);
            float W = getWidth();
            fade(c, 12, 7, 3, new float[]{ 0f, .3f, .5f, .65f, .78f, .9f, 1f },
                new float[]{ .95f * a, .88f * a, .68f * a, .45f * a, .24f * a, .08f * a, 0f });

            // the flare: a long thin streak of light through the naam, opening out
            // from the centre like an anamorphic lens catching a flame
            float open = easeOut((t - 150) / 900f);
            float breathe = .85f + .15f * (float) Math.sin(t / 700.0);
            ellipse(c, cx, cy, W * .55f * (.4f + .6f * open), 46 * d,
                new int[]{ argb(.3f * a * breathe, 255, 140, 50), argb(0, 255, 140, 50) }, null);
            ellipse(c, cx, cy + th * .08f, W * .62f * open, 5 * d,
                new int[]{ argb(.6f * a * breathe, 255, 214, 150),
                           argb(.35f * a * breathe, 255, 150, 60),
                           argb(0, 255, 120, 40) },
                new float[]{ 0f, .35f, 1f });

            drawMotes(c, t, a, BOKEH);          // out of focus, behind

            // gilded type: focus-pull in, lit from within
            float s = 1.08f - .08f * easeOut(t / 900f);
            float top = cy - th / 2, bot = cy + th / 2;
            c.save();
            c.scale(s, s, cx, cy);
            text.setShader(new LinearGradient(0, top, 0, bot,
                new int[]{ 0xFFFFF4D6, 0xFFF6CF7A, 0xFFE0A64A, 0xFFB9772A },
                new float[]{ 0f, .42f, .7f, 1f }, Shader.TileMode.CLAMP));
            text.setAlpha(Math.round(255 * a));
            text.setShadowLayer(12 * d, 0, 0, argb(.5f * a, 255, 150, 50));
            c.drawText(naam, cx, base, text);
            text.clearShadowLayer();

            // a gleam crosses the gold — first as it settles, then every few seconds
            float since = t - 900;
            float sp = since > 0 ? (since % 3600) / 1100f : -1;
            if (sp >= 0 && sp <= 1) {
                float sx = cx - tw / 2 - 60 * d + (tw + 120 * d) * easeInOut(sp);
                text.setShader(new LinearGradient(sx - 40 * d, top, sx + 40 * d, bot,
                    new int[]{ argb(0, 255, 255, 255), argb(.85f, 255, 252, 240), argb(0, 255, 255, 255) },
                    null, Shader.TileMode.CLAMP));
                c.drawText(naam, cx, base, text);
            }
            text.setShader(null);
            text.setAlpha(255);
            c.restore();

            drawMotes(c, t, a, SPARK);          // sharp, in front
        }

        private static final int BOKEH = 0, SPARK = 1;

        /**
         * Bokeh: big soft discs, slow. Sparks: tiny hot points with short trails,
         * quick. Fields: {kind, born, x offset, life, speed px/s, radius, phase, peak}.
         */
        private float[] newMote(int kind, float born) {
            float spread = Math.max(tw * 1.8f, 220 * d);
            if (kind == BOKEH) {
                return new float[]{ BOKEH, born, (rnd.nextFloat() - .5f) * spread,
                    4200 + rnd.nextFloat() * 2400, (6 + rnd.nextFloat() * 8) * d,
                    (7 + rnd.nextFloat() * 14) * d, rnd.nextFloat() * 6.283f, .07f + rnd.nextFloat() * .08f };
            }
            return new float[]{ SPARK, born, (rnd.nextFloat() - .5f) * spread * .8f,
                1600 + rnd.nextFloat() * 1400, (26 + rnd.nextFloat() * 30) * d,
                (.6f + rnd.nextFloat() * .9f) * d, rnd.nextFloat() * 6.283f, .75f + rnd.nextFloat() * .25f };
        }

        private void drawMotes(Canvas c, float t, float a, int kind) {
            if (motes == null) return;
            for (int i = 0; i < motes.length; i++) {
                float[] m = motes[i];
                if (m[0] != kind) continue;
                float age = t - m[1];
                if (age > m[3]) { m = motes[i] = newMote(kind, t); age = 0; }
                float env = (float) Math.sin(Math.PI * age / m[3]);
                float rise = m[4] * age / 1000f;
                if (kind == BOKEH) {
                    float x = cx + m[2] + (float) Math.sin(age / 900.0 + m[6]) * 10 * d;
                    float y = cy + 24 * d - rise;
                    float al = m[7] * env * a;
                    fill.setShader(new RadialGradient(x, y, m[5],
                        new int[]{ argb(al * .8f, 255, 190, 110), argb(al, 255, 190, 110), argb(0, 255, 190, 110) },
                        new float[]{ 0f, .75f, 1f }, Shader.TileMode.CLAMP));
                    c.drawRect(x - m[5], y - m[5], x + m[5], y + m[5], fill);
                    fill.setShader(null);
                } else {
                    float x = cx + m[2] + (float) Math.sin(age / 400.0 + m[6]) * 5 * d;
                    float y = cy + th * .3f - rise;
                    float al = m[7] * env * a * (.6f + .4f * (float) Math.sin(age / 90.0 + m[6]));
                    float tail = m[4] * .18f;
                    stroke.setShader(new LinearGradient(x, y, x, y + tail,
                        argb(al, 255, 226, 170), argb(0, 255, 226, 170), Shader.TileMode.CLAMP));
                    stroke.setStrokeWidth(m[5] * 1.4f);
                    c.drawLine(x, y, x, y + tail, stroke);
                    stroke.setShader(null);
                    fill.setColor(argb(al, 255, 240, 205));
                    c.drawCircle(x, y, m[5], fill);
                }
            }
        }

        /** How the edge light falls away from the bezel: steep, then a long faint reach. */
        private static final float[] FALL_AT = { 0f, .04f, .15f, .38f, .7f, 1f };
        private static final float[] FALL_K  = { 1f, .9f, .5f, .2f, .06f, 0f };

        /* ---- Aurora: light flowing along the top edge; the naam floats beneath ---- */
        private void drawAurora(Canvas c, float t) {
            float a = easeOut(t / 800f);
            float pour = easeOut(t / 1100f);        // the light pours down from the edge
            float s = t / 1000f;
            float W = getWidth();
            fade(c, 8, 6, 14, new float[]{ 0f, .4f, .64f, .84f, 1f },
                new float[]{ .92f * a, .82f * a, .48f * a, .15f * a, 0f });

            // One continuous band of colour hugging the edge — not blobs — falling
            // off the way light does. Two flows cross in opposite directions so the
            // hues keep mixing. Built in a layer, masked, then screened on.
            float G = 170 * d * (.35f + .65f * pour) * (.92f + .08f * (float) Math.sin(s * 1.3));
            layer.set(0, 0, W, G);
            light.setAlpha(Math.round(255 * a));
            int save = c.saveLayer(layer, light);
            fill.setShader(flow(s * 70 * d, W));
            c.drawRect(layer, fill);
            fill.setShader(null);
            screen.setShader(flow(-s * 45 * d + W * .37f, W));
            screen.setAlpha(140);
            c.drawRect(layer, screen);
            screen.setShader(null);
            screen.setAlpha(255);
            int[] fall = new int[FALL_K.length];
            for (int i = 0; i < fall.length; i++) fall[i] = argb(FALL_K[i], 0, 0, 0);
            mask.setShader(new LinearGradient(0, 0, 0, G, fall, FALL_AT, Shader.TileMode.CLAMP));
            c.drawRect(layer, mask);
            c.restoreToCount(save);

            // the bezel itself runs hot
            screen.setColor(argb(.35f * a, 255, 255, 255));
            c.drawRect(0, 0, W, 1.5f * d, screen);
            screen.setColor(Color.BLACK);

            // the naam drifts down, a little of the light caught in it
            float ta = easeOut((t - 300) / 700f);
            float top = cy - th / 2, bot = cy + th / 2;
            text.setShader(new LinearGradient(0, top, 0, bot, 0xFFFFFFFF, 0xFFE9E4FF, Shader.TileMode.CLAMP));
            text.setAlpha(Math.round(255 * ta));
            text.setShadowLayer(12 * d, 0, 0, argb(.55f * ta, 150, 110, 255));
            c.drawText(naam, cx, base - 8 * d * (1 - ta), text);
            text.clearShadowLayer();
            text.setShader(null);
            text.setAlpha(255);
        }

        /** The palette as a horizontal gradient, one cycle per screen width, slid by `shift`. */
        private LinearGradient flow(float shift, float W) {
            int n = AURORA.length;
            float off = ((shift % W) + W) % W;
            int[] cols = new int[2 * n + 1];
            for (int k = 0; k <= 2 * n; k++) {
                int[] col = AURORA[k % n];
                cols[k] = Color.rgb(col[0], col[1], col[2]);
            }
            return new LinearGradient(-off, 0, 2 * W - off, 0, cols, null, Shader.TileMode.CLAMP);
        }
    }

    /**
     * Tracks each chant in SharedPreferences so the History page can show real data.
     * Stores: total count, daily count (by date), and recent activity (last 20 as JSON).
     */
    private void trackChant() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit();
            
            // Total count
            int total = prefs.getInt("chant_total", 0);
            editor.putInt("chant_total", total + 1);
            
            // Daily count keyed by date
            String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            int dailyCount = prefs.getInt("chant_" + today, 0);
            editor.putInt("chant_" + today, dailyCount + 1);

            // Days with at least one jap, oldest first. The app counts the streak
            // from these, so they're kept far longer than the 8 days of per-day
            // counts below — about a year.
            String days = prefs.getString("jap_days", "");
            if (!days.endsWith(today)) {
                days = days.isEmpty() ? today : days + "," + today;
                String[] parts = days.split(",");
                if (parts.length > 400) {
                    days = android.text.TextUtils.join(",",
                        java.util.Arrays.copyOfRange(parts, parts.length - 400, parts.length));
                }
                editor.putString("jap_days", days);
            }
            
            // Recent activity (JSON array, keep last 20)
            String recentJson = prefs.getString("recent_chants", "[]");
            JSONArray recent = new JSONArray(recentJson);
            JSONObject entry = new JSONObject();
            entry.put("naam", currentNaam);
            entry.put("timestamp", System.currentTimeMillis());
            
            JSONArray newRecent = new JSONArray();
            newRecent.put(entry);
            for (int i = 0; i < Math.min(recent.length(), 19); i++) {
                newRecent.put(recent.get(i));
            }
            editor.putString("recent_chants", newRecent.toString());
            
            // Cleanup old daily keys (run once per day to prevent SharedPrefs bloat)
            String lastCleanup = prefs.getString("last_cleanup", "");
            if (!today.equals(lastCleanup)) {
                editor.putString("last_cleanup", today);
                // Remove chant_ keys older than 8 days
                java.util.Calendar cal = java.util.Calendar.getInstance();
                cal.add(java.util.Calendar.DAY_OF_YEAR, -8);
                SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
                // Check last 60 days for stale keys
                for (int d = 8; d < 68; d++) {
                    java.util.Calendar old = java.util.Calendar.getInstance();
                    old.add(java.util.Calendar.DAY_OF_YEAR, -d);
                    String oldKey = "chant_" + sdf.format(old.getTime());
                    if (prefs.contains(oldKey)) {
                        editor.remove(oldKey);
                    }
                }
            }
            
            editor.apply();
            Log.d(TAG, "Chant tracked: total=" + (total + 1) + ", today=" + (dailyCount + 1));
        } catch (Exception e) {
            Log.e(TAG, "Error tracking chant", e);
        }
    }

    private void removeOverlay() {
        final View v = overlayView;
        if (v != null && v.isAttachedToWindow()) {
            // null the field first: the exit animation is async, and a second
            // removeOverlay() landing mid-flight would try to detach it twice
            overlayView = null;
            animateOutAndRemove(v, () -> {
                try {
                    if (v.isAttachedToWindow()) windowManager.removeView(v);
                } catch (Exception e) {
                    Log.e(TAG, "Error removing overlay", e);
                }
            });
        } else if (v != null) {
            overlayView = null;
            cancelFx();   // never attached, so no exit will stop its clock
        }
        // Stop any playing naam sound when overlay is removed
        stopNaamSound();
    }

    private void vibrate() {
        Vibrator vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (vibrator == null) return;
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createWaveform(
                new long[]{0, 100, 50, 100, 50, 150}, -1));
        } else {
            vibrator.vibrate(new long[]{0, 100, 50, 100, 50, 150}, -1);
        }
    }

    /**
     * Repeat the chant while the overlay is up, but never cut one in half.
     * setLooping(true) chops mid-word the instant the overlay closes unless the
     * clip length happens to divide the display time — so instead we replay on
     * completion only while a whole pass still fits.
     */
    private void repeatWhileVisible(MediaPlayer mp) {
        mp.setLooping(false);
        final long endsAt = System.currentTimeMillis() + showMs;
        mp.setOnCompletionListener(p -> {
            try {
                if (System.currentTimeMillis() + p.getDuration() <= endsAt) {
                    p.seekTo(0);
                    p.start();
                }
            } catch (Exception e) {
                Log.w(TAG, "Could not repeat naam sound", e);
            }
        });
    }

    /**
     * Play on the ALARM channel by default, not MEDIA. A reminder that only works
     * when the user happens to have media volume up isn't a reminder — plenty of
     * people keep media at zero while their alarm volume stays loud.
     *
     * But with earphones in (wired, USB or Bluetooth), Android sends alarms to
     * the phone's own speaker, so the naam plays out loud in a pocket and the
     * person wearing earbuds never hears it. Then MEDIA is right: it follows the
     * earphones and ducks whatever they're listening to. If media volume is at
     * zero we stay on ALARM, so the naam is never silent.
     */
    private static boolean useMediaChannel(Context ctx) {
        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            if (!earphonesConnected(am)) return false;
            return am.getStreamVolume(AudioManager.STREAM_MUSIC) > 0;
        } catch (Exception e) {
            Log.w(TAG, "Could not check audio output", e);
            return false;
        }
    }

    /** True when wired, USB or Bluetooth earphones (or a hearing aid) are connected. */
    private static boolean earphonesConnected(AudioManager am) {
        for (AudioDeviceInfo d : am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || t == AudioDeviceInfo.TYPE_USB_HEADSET
                    || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                return true;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    && t == AudioDeviceInfo.TYPE_HEARING_AID) {
                return true;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                return true;
            }
        }
        return false;
    }

    private static AudioAttributes naamAudioAttributes(Context ctx) {
        boolean media = useMediaChannel(ctx);
        return new AudioAttributes.Builder()
            .setUsage(media ? AudioAttributes.USAGE_MEDIA : AudioAttributes.USAGE_ALARM)
            .setContentType(media ? AudioAttributes.CONTENT_TYPE_SPEECH
                                  : AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
    }

    /** Duck whatever else is playing for the few seconds the naam sounds. */
    private void requestNaamFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                audioFocusRequest = new AudioFocusRequest.Builder(
                        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(naamAudioAttributes(this))
                    .build();
                am.requestAudioFocus(audioFocusRequest);
            } else {
                am.requestAudioFocus(null,
                    useMediaChannel(this) ? AudioManager.STREAM_MUSIC : AudioManager.STREAM_ALARM,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not take audio focus", e);
        }
    }

    private void abandonNaamFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (audioFocusRequest != null) {
                    am.abandonAudioFocusRequest(audioFocusRequest);
                    audioFocusRequest = null;
                }
            } else {
                am.abandonAudioFocus(null);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not release audio focus", e);
        }
    }

    /** res/raw file name for a built-in naam, or null for a user's own naam. */
    private static String soundResFor(String naam) {
        // must match res/raw/ filenames exactly
        if ("राम".equals(naam)) return "ram";
        if ("कृष्ण".equals(naam)) return "krishna";
        if ("राधा".equals(naam)) return "radha";
        if ("शिव".equals(naam)) return "shiv";
        if ("सांब सदाशिव".equals(naam)) return "saamba_sadashiv";
        if ("राधा वल्लभ श्री हरिवंश".equals(naam)) return "radha_vallabh";
        if ("वाहेगुरु".equals(naam)) return "waheguru";
        return null;
    }

    /**
     * Opens the naam's sound, prepared and on the alarm channel, or returns null
     * if that naam has no sound. Shared with the plugin's preview so "Preview
     * sound" in Settings is exactly what a reminder plays. Never leaks a player:
     * on failure anything half-built is released before the exception escapes.
     */
    static MediaPlayer openNaamPlayer(Context ctx, String naam) throws Exception {
        String resName = soundResFor(naam);
        if (resName != null) {
            int resId = ctx.getResources().getIdentifier(resName, "raw", ctx.getPackageName());
            if (resId == 0) {
                Log.w(TAG, "Sound resource not found in res/raw/: " + resName);
                return null;
            }
            MediaPlayer mp = MediaPlayer.create(ctx, resId, naamAudioAttributes(ctx),
                    AudioManager.AUDIO_SESSION_ID_GENERATE);
            if (mp == null) Log.w(TAG, "Could not open preset naam sound: " + resName);
            return mp;
        }

        // Custom naam — saved custom sound file in internal storage
        File customSoundFile = new File(ctx.getFilesDir(), "custom_naam_sound.mp3");
        if (!customSoundFile.exists() || customSoundFile.length() == 0) {
            Log.d(TAG, "No custom sound file for naam: " + naam);
            return null;
        }
        MediaPlayer mp = new MediaPlayer();
        try {
            mp.setAudioAttributes(naamAudioAttributes(ctx));
            mp.setDataSource(customSoundFile.getAbsolutePath());
            mp.prepare();
            return mp;
        } catch (Exception e) {
            try { mp.release(); } catch (Exception ignored) { }
            throw e;
        }
    }

    /**
     * The user's naam-volume setting (10–100%, saved by the plugin) as a player
     * gain. This scales within the phone's alarm volume — it never changes the
     * system alarm level, so the user's alarm clock is untouched.
     *
     * Mapped across 30 dB rather than linearly: loudness is heard roughly on a
     * log scale, and a linear gain puts nearly all the audible change in the
     * bottom fifth of the slider.
     */
    static float naamGain(Context ctx) {
        int pct = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getInt("volume", 100);
        pct = Math.max(10, Math.min(100, pct));
        return (float) Math.pow(10, (pct - 100) * 0.015);
    }

    private void playNaamSound() {
        // Stop any previously playing sound
        stopNaamSound();

        // Built while local so a half-constructed player is always released. Android
        // caps how many MediaPlayers can exist at once; leaking one per reminder
        // eventually kills audio app-wide until the app is force-stopped.
        MediaPlayer mp = null;
        try {
            mp = openNaamPlayer(this, currentNaam);
            if (mp == null) return;

            float gain = naamGain(this);
            mp.setVolume(gain, gain);

            // a naam longer than "Show for" keeps the popup up until it's said in
            // full (plus a breath), never cut mid-word
            int clipMs = 0;
            try { clipMs = mp.getDuration(); } catch (Exception ignored) { }
            if (clipMs > 0) {
                showMs = Math.max(dismissSeconds * 1000L, Math.min(MAX_SHOW_MS, clipMs + 400L));
            }

            requestNaamFocus();
            repeatWhileVisible(mp);
            mp.start();
            mediaPlayer = mp;   // only take ownership once it is actually playing
            mp = null;
            Log.d(TAG, "Playing naam sound: " + currentNaam + " at gain " + gain);
        } catch (Exception e) {
            // Unsupported codec, truncated download, renamed non-audio file, etc.
            Log.e(TAG, "Error playing naam sound", e);
        } finally {
            if (mp != null) {
                try { mp.release(); } catch (Exception ignored) { }
            }
        }
    }

    private void stopNaamSound() {
        MediaPlayer mp = mediaPlayer;
        mediaPlayer = null;
        if (mp != null) {
            // Drop the repeat handler first so it cannot fire mid-teardown
            try { mp.setOnCompletionListener(null); } catch (Exception ignored) { }
            try {
                if (mp.isPlaying()) mp.stop();
            } catch (Exception e) {
                // isPlaying()/stop() throw if the player is in an error state —
                // release() must still run or the native player leaks
                Log.w(TAG, "Error stopping sound", e);
            } finally {
                try { mp.release(); } catch (Exception e) { Log.w(TAG, "Error releasing player", e); }
            }
        }
        abandonNaamFocus();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Naam Jaap Reminders",
                NotificationManager.IMPORTANCE_DEFAULT  // Changed from LOW - some OEMs kill LOW-importance services
            );
            channel.setDescription("Keeps Naam Jaap running for overlay alerts");
            channel.setShowBadge(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        SERVICE_ALIVE = false;
        Log.d(TAG, "OverlayService onDestroy called, isRunning=" + isRunning + ", intentional=" + isBeingDestroyed);
        removeOverlay();
        stopNaamSound(); // Ensure sound is cleaned up
        stopHeartbeat();
        handler.removeCallbacksAndMessages(null);
        
        // If we were running and this wasn't an intentional stop,
        // Android killed us — make sure alarm is still scheduled for recovery
        if (isRunning && !isBeingDestroyed) {
            Log.w(TAG, "Service killed by system while running! Re-scheduling alarm for recovery.");
            // Make sure the next alarm is scheduled so the chain doesn't break
            try {
                resumeAlarmSchedule();
            } catch (Exception e) {
                Log.e(TAG, "Error re-scheduling alarm in onDestroy", e);
            }
            
            // Also schedule a quick restart
            scheduleServiceRestart();
        }

        super.onDestroy();
        Log.d(TAG, "OverlayService destroyed");
    }
    
    private void scheduleServiceRestart() {
        // Use a DIFFERENT request code (99) so it doesn't cancel the main alarm chain (code 0)
        // But use a DIFFERENT action so we can distinguish restart from regular alarm
        Intent restartIntent = new Intent(this, AlarmReceiver.class);
        restartIntent.setAction(AlarmReceiver.ACTION_ALARM_TRIGGER);
        restartIntent.putExtra("naam", currentNaam);
        restartIntent.putExtra("dismiss", dismissSeconds);
        restartIntent.putExtra("vibration", vibrationEnabled);
        restartIntent.putExtra("sound", soundEnabled);
        restartIntent.putExtra("style", overlayStyle);
        restartIntent.putExtra("interval", intervalMinutes);
        restartIntent.putExtra("is_restart", true);
        
        PendingIntent restartPendingIntent = PendingIntent.getBroadcast(this, 99, restartIntent, 
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        
        long restartTime = System.currentTimeMillis() + 10000; // 10 seconds (give system time to settle)
        try {
            // Use AlarmClock even for restart to ensure it fires
            Intent showIntent = new Intent(this, MainActivity.class);
            PendingIntent showPendingIntent = PendingIntent.getActivity(this, 3, showIntent,
                PendingIntent.FLAG_IMMUTABLE);
            AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(restartTime, showPendingIntent);
            alarmManager.setAlarmClock(info, restartPendingIntent);
            Log.d(TAG, "Service restart scheduled in 10 seconds via AlarmClock");
        } catch (Exception e) {
            Log.e(TAG, "Error scheduling service restart", e);
            // Fallback
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, restartTime, restartPendingIntent);
                } else {
                    alarmManager.setExact(AlarmManager.RTC_WAKEUP, restartTime, restartPendingIntent);
                }
            } catch (Exception e2) {
                Log.e(TAG, "Fallback restart scheduling also failed", e2);
            }
        }
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // App swiped from recent apps - actively restart the service
        if (isRunning) {
            Log.d(TAG, "Task removed but reminders running - ensuring alarm chain");
            
            // Keep the existing due time — swiping the app away must not push the
            // next reminder a full interval into the future
            resumeAlarmSchedule();
            
            // Also schedule immediate service restart
            scheduleServiceRestart();
        }
        super.onTaskRemoved(rootIntent);
    }
}
