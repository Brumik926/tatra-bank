package com.brumik926.tatrabank;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.brumik926.tatrabank.remote.RemoteAccessPlugin;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

import java.util.ArrayList;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected ArrayList<Class<? extends Plugin>> getPlugins() {
        ArrayList<Class<? extends Plugin>> plugins = super.getPlugins();
        plugins.add(RemoteAccessPlugin.class);
        return plugins;
    }
}
