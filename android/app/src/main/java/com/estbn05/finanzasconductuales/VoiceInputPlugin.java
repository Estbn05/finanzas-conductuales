package com.estbn05.finanzasconductuales;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.speech.RecognizerIntent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.Locale;

/**
 * Registro por voz: opens the phone's own speech dialog (Google's, usually) and returns
 * what it understood as text. The dialog listens, not the app, so the app needs no
 * microphone permission and never handles audio. voice-expense.js reads the text.
 */
@CapacitorPlugin(name = "VoiceInput")
public class VoiceInputPlugin extends Plugin {

    private Intent recognizeIntent(String prompt) {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        String language = Locale.getDefault().getLanguage().equals("es") ? Locale.getDefault().toLanguageTag() : "es-CO";
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
        if (prompt != null && !prompt.isEmpty()) {
            intent.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt);
        }
        return intent;
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", recognizeIntent(null).resolveActivity(getContext().getPackageManager()) != null);
        call.resolve(result);
    }

    @PluginMethod
    public void listen(PluginCall call) {
        try {
            startActivityForResult(call, recognizeIntent(call.getString("prompt", "")), "heard");
        } catch (ActivityNotFoundException error) {
            call.reject("unavailable", error);
        }
    }

    @ActivityCallback
    private void heard(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        JSArray texts = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ArrayList<String> matches = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (matches != null) {
                for (String match : matches) {
                    texts.put(match);
                }
            }
        }
        JSObject response = new JSObject();
        response.put("texts", texts);
        call.resolve(response);
    }
}
