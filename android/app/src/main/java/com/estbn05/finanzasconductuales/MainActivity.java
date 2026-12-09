package com.estbn05.finanzasconductuales;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WidgetBridgePlugin.class);
        registerPlugin(BiometricAuthPlugin.class);
        registerPlugin(BankNotificationsPlugin.class);
        registerPlugin(ScreenTextPlugin.class);
        registerPlugin(VoiceInputPlugin.class);
        super.onCreate(savedInstanceState);
        getBridge().getWebView().setVerticalScrollBarEnabled(false);
        getBridge().getWebView().setHorizontalScrollBarEnabled(false);
    }
}
