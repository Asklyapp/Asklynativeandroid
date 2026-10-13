package com.askly.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Parsed native-requirements.json. */
final class RemoteManifest {
    final int version;
    final String entryPath;
    final List<String> priorityAssets;
    final List<String> assetList;

    RemoteManifest(int version, String entryPath, List<String> priorityAssets, List<String> assetList) {
        this.version = version;
        this.entryPath = entryPath;
        this.priorityAssets = priorityAssets;
        this.assetList = assetList;
    }

    static RemoteManifest parse(String json) throws JSONException {
        JSONObject o = new JSONObject(json);
        return new RemoteManifest(
                o.getInt("version"),
                o.getString("entryPath"),
                strings(o.getJSONArray("priorityAssets")),
                strings(o.getJSONArray("assetList")));
    }

    private static List<String> strings(JSONArray a) throws JSONException {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) out.add(a.getString(i));
        return out;
    }

    String toJson() throws JSONException {
        JSONObject o = new JSONObject();
        o.put("version", version);
        o.put("entryPath", entryPath);
        o.put("priorityAssets", new JSONArray(priorityAssets));
        o.put("assetList", new JSONArray(assetList));
        return o.toString();
    }

    /** Rejects anything that wouldn't actually work. */
    boolean isValid() {
        if (entryPath.isEmpty() || assetList.isEmpty() || priorityAssets.isEmpty()) return false;
        if (!assetList.contains(entryPath)) return false;
        return assetList.containsAll(priorityAssets);
    }
}
