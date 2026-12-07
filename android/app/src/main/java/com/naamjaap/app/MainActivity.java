package com.naamjaap.app;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register our custom plugins
        registerPlugin(OverlayReminderPlugin.class);
        registerPlugin(InAppUpdatePlugin.class);
        super.onCreate(savedInstanceState);

        // No permission prompt here. The notification permission used to be asked
        // the instant the app opened — over the loading screen, before anything
        // said what it was for — so people denied it, and Android only lets us ask
        // twice. app.js now asks on the first Start (and when the Notification
        // style is picked), through LocalNotifications.requestPermissions().

        // Back closes what's on top first — the tour, a sheet, Settings, the naam
        // list — then returns to Home (app.js handleBack). Only when that has
        // nothing left to close does Android's own back run and leave the app;
        // it used to leave the app straight away, mid-sheet or mid-tour.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (web == null) { leave(); return; }
                web.evaluateJavascript(
                    "(window.app && window.app.handleBack && window.app.handleBack()) ? 'used' : 'free'",
                    result -> { if (!"\"used\"".equals(result)) leave(); });
            }

            private void leave() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }
}
