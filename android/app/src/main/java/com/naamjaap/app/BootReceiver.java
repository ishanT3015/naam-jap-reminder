package com.naamjaap.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

/**
 * Restarts reminders after device reboot
 */
public class BootReceiver extends BroadcastReceiver {
    private static final String TAG = "BootReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        // QUICKBOOT_POWERON was already declared in the manifest but never handled
        // here, so on OEMs that send it instead of BOOT_COMPLETED reminders never
        // came back after a reboot. MY_PACKAGE_REPLACED covers app updates, which
        // otherwise stop reminders until the user reopens the app and taps Start.
        boolean shouldRestore =
            Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || "android.intent.action.QUICKBOOT_POWERON".equals(action);

        if (!shouldRestore) return;

        // the daily schedule's alarms don't survive a reboot or an update either;
        // an edge that passed while the phone was off is applied now
        try {
            DailySchedule.restore(context);
        } catch (Exception e) {
            Log.e(TAG, "Could not restore the daily schedule", e);
        }

        SharedPreferences prefs = context.getSharedPreferences("NaamJaapPrefs", Context.MODE_PRIVATE);
        if (!prefs.getBoolean("reminders_running", false)) {
            Log.d(TAG, "Reminders were not running, nothing to restore after " + action);
            return;
        }

        Log.d(TAG, "Restoring reminders after " + action);

        // RESTART rather than START: the service reloads every setting from prefs
        // and resumes the pending due time. START would reset the countdown, and
        // would also lose the popup style, which was never among the extras here.
        Intent serviceIntent = new Intent(context, OverlayService.class);
        serviceIntent.setAction("RESTART");

        // Android can refuse a foreground start here: QUICKBOOT_POWERON isn't on
        // its list of broadcasts allowed to start one from the background, and
        // some OEMs restrict boot starts further. Uncaught, that crashed the app
        // in the background at every boot. Refused is fine: BOOT_COMPLETED usually
        // follows and succeeds, and the WorkManager watchdog (which survives
        // reboots) re-arms an overdue reminder on its next run.
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
        } catch (Exception e) {
            Log.e(TAG, "Could not restart reminders after " + action, e);
        }
    }
}
