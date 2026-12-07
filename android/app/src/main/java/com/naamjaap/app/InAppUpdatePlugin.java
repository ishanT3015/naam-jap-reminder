package com.naamjaap.app;

import android.app.Activity;
import android.content.IntentSender;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import com.google.android.play.core.appupdate.AppUpdateInfo;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.appupdate.AppUpdateOptions;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.UpdateAvailability;

@CapacitorPlugin(name = "InAppUpdate")
public class InAppUpdatePlugin extends Plugin {

    private static final String TAG = "InAppUpdate";
    private static final int UPDATE_REQUEST_CODE = 2001;
    private AppUpdateManager appUpdateManager;

    @Override
    public void load() {
        appUpdateManager = AppUpdateManagerFactory.create(getContext());
    }

    @PluginMethod()
    public void checkForUpdate(PluginCall call) {
        try {
            appUpdateManager.getAppUpdateInfo().addOnSuccessListener(appUpdateInfo -> {
                JSObject result = new JSObject();
                
                int availability = appUpdateInfo.updateAvailability();
                boolean updateAvailable = (availability == UpdateAvailability.UPDATE_AVAILABLE);
                boolean immediateAllowed = appUpdateInfo.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE);
                boolean flexibleAllowed = appUpdateInfo.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE);
                
                result.put("updateAvailable", updateAvailable);
                result.put("immediateUpdateAllowed", immediateAllowed);
                result.put("flexibleUpdateAllowed", flexibleAllowed);
                result.put("availableVersionCode", appUpdateInfo.availableVersionCode());
                try {
                    result.put("currentVersionCode", getContext().getPackageManager()
                        .getPackageInfo(getContext().getPackageName(), 0).versionCode);
                } catch (Exception ex) {
                    result.put("currentVersionCode", -1);
                }
                
                // Include staleness info (days since update became available)
                Integer staleness = appUpdateInfo.clientVersionStalenessDays();
                result.put("stalenessDays", staleness != null ? staleness : 0);
                
                Log.d(TAG, "Update check: available=" + updateAvailable + 
                    ", immediate=" + immediateAllowed + ", flexible=" + flexibleAllowed);
                
                call.resolve(result);
            }).addOnFailureListener(e -> {
                Log.e(TAG, "Update check failed", e);
                JSObject result = new JSObject();
                result.put("updateAvailable", false);
                result.put("error", e.getMessage());
                call.resolve(result);
            });
        } catch (Exception e) {
            Log.e(TAG, "Update check exception", e);
            JSObject result = new JSObject();
            result.put("updateAvailable", false);
            result.put("error", e.getMessage());
            call.resolve(result);
        }
    }

    @PluginMethod()
    public void startUpdate(PluginCall call) {
        String type = call.getString("type", "flexible");
        int updateType = "immediate".equals(type) ? AppUpdateType.IMMEDIATE : AppUpdateType.FLEXIBLE;

        try {
            appUpdateManager.getAppUpdateInfo().addOnSuccessListener(appUpdateInfo -> {
                if (appUpdateInfo.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
                        && appUpdateInfo.isUpdateTypeAllowed(updateType)) {
                    try {
                        Activity activity = getActivity();
                        appUpdateManager.startUpdateFlowForResult(
                            appUpdateInfo,
                            activity,
                            AppUpdateOptions.newBuilder(updateType).build(),
                            UPDATE_REQUEST_CODE
                        );
                        call.resolve(new JSObject().put("started", true));
                    } catch (IntentSender.SendIntentException e) {
                        Log.e(TAG, "Update flow failed", e);
                        call.reject("Failed to start update flow: " + e.getMessage());
                    }
                } else {
                    call.reject("Update not available or type not allowed");
                }
            }).addOnFailureListener(e -> {
                Log.e(TAG, "Failed to get update info", e);
                call.reject("Failed to get update info: " + e.getMessage());
            });
        } catch (Exception e) {
            Log.e(TAG, "Start update exception", e);
            call.reject("Exception: " + e.getMessage());
        }
    }
}
