package com.naamjaap.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;
import android.util.Log;

/**
 * Static BroadcastReceiver for alarm triggers.
 * This survives process death because it's registered in AndroidManifest.xml
 */
public class AlarmReceiver extends BroadcastReceiver {
    private static final String TAG = "AlarmReceiver";
    public static final String ACTION_ALARM_TRIGGER = "com.naamjaap.app.ALARM_TRIGGER";

    @Override
    public void onReceive(Context context, Intent intent) {
        Log.d(TAG, "Alarm received! Action: " + intent.getAction());
        
        // Acquire a wake lock to ensure the device stays awake long enough
        PowerManager powerManager = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wakeLock = powerManager.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK, 
            "NaamJaap::AlarmWakeLock"
        );
        // Held with a timeout and deliberately NOT released when this method returns:
        // startForegroundService() only queues the start, so releasing straight away
        // lets a dozing CPU go back to sleep before onStartCommand ever runs. The
        // timeout is the release path.
        wakeLock.acquire(15 * 1000L);

        try {
            if (ACTION_ALARM_TRIGGER.equals(intent.getAction())) {
                // Get extras from the alarm intent
                String naam = intent.getStringExtra("naam");
                int dismiss = intent.getIntExtra("dismiss", 5);
                boolean vibration = intent.getBooleanExtra("vibration", true);
                int interval = intent.getIntExtra("interval", 10);
                boolean isRestart = intent.getBooleanExtra("is_restart", false);
                
                // Determine the action: restart just re-establishes the service,
                // regular alarm shows the overlay
                Intent serviceIntent = new Intent(context, OverlayService.class);
                if (isRestart) {
                    // Restart after a system kill. RESTART (not START) so the service
                    // resumes the schedule it already had — START runs startReminders(),
                    // which resets the countdown to a fresh interval and means the
                    // reminder never comes due on phones that kill us repeatedly.
                    serviceIntent.setAction("RESTART");
                    Log.d(TAG, "Restart alarm fired - re-establishing service");
                } else {
                    serviceIntent.setAction("ALARM_TRIGGERED");
                    Log.d(TAG, "Regular alarm fired - showing overlay, naam: " + naam);
                }
                serviceIntent.putExtra("naam", naam != null ? naam : "राम");
                serviceIntent.putExtra("dismiss", dismiss);
                serviceIntent.putExtra("vibration", vibration);
                serviceIntent.putExtra("sound", intent.getBooleanExtra("sound", true));
                serviceIntent.putExtra("interval", interval);
                serviceIntent.putExtra("style", intent.getStringExtra("style"));
                
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(serviceIntent);
                } else {
                    context.startService(serviceIntent);
                }
            }
        } catch (Exception e) {
            // Only release early on failure — on the success path the timeout does it,
            // so the CPU stays up long enough for the service to actually start.
            Log.e(TAG, "Error handling alarm", e);
            if (wakeLock.isHeld()) {
                wakeLock.release();
            }
        }
    }
}
