package ai.nostroma.android;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Shared pairing state and the small HTTP client the Android app uses. */
public final class NostromaClient {
    private static final String PREFS = "nostroma";
    private static final String KEY_TOKEN = "token";
    private static final String KEY_BASE_URL = "baseUrl";
    private static final String KEY_DESKTOP_NAME = "desktopName";
    private static final String KEY_DEVICE_ID = "deviceId";
    private static final String KEY_MODELS = "modelsJson";
    private static final String KEY_DEFAULT_MODEL = "defaultModel";
    private static final String KEY_SELECTED_MODEL = "selectedModel";
    private static final String KEY_VERSION = "version";

    private final Context appContext;
    private final SharedPreferences prefs;

    public NostromaClient(Context context) {
        appContext = context.getApplicationContext();
        prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public String getToken() { return prefs.getString(KEY_TOKEN, ""); }
    public String getBaseUrl() { return prefs.getString(KEY_BASE_URL, ""); }
    public String getDesktopName() { return prefs.getString(KEY_DESKTOP_NAME, "Nostroma"); }
    public String getVersion() { return prefs.getString(KEY_VERSION, ""); }
    public String getDefaultModel() { return prefs.getString(KEY_DEFAULT_MODEL, ""); }

    public boolean isPaired() {
        return !getToken().isEmpty() && !getBaseUrl().isEmpty();
    }

    public String deviceId() {
        String id = prefs.getString(KEY_DEVICE_ID, "");
        if (id.isEmpty()) {
            id = "android-" + UUID.randomUUID().toString();
            prefs.edit().putString(KEY_DEVICE_ID, id).apply();
        }
        return id;
    }

    public void savePairing(JSONObject response, String fallbackUrl) {
        String token = response.optString("token", "");
        String baseUrl = response.optString("baseUrl", fallbackUrl);
        JSONArray models = response.optJSONArray("models");
        String defaultModel = response.optString("defaultModel", "");
        if (defaultModel.isEmpty() && models != null && models.length() > 0) {
            JSONObject first = models.optJSONObject(0);
            if (first != null) defaultModel = first.optString("id", "");
        }
        prefs.edit()
                .putString(KEY_TOKEN, token)
                .putString(KEY_BASE_URL, normalizeBaseUrl(baseUrl))
                .putString(KEY_DESKTOP_NAME, response.optString("desktopName", "Nostroma"))
                .putString(KEY_VERSION, response.optString("version", ""))
                .putString(KEY_MODELS, models == null ? "[]" : models.toString())
                .putString(KEY_DEFAULT_MODEL, defaultModel)
                .putString(KEY_SELECTED_MODEL, defaultModel)
                .apply();
    }

    public void clearPairing() {
        prefs.edit()
                .remove(KEY_TOKEN)
                .remove(KEY_BASE_URL)
                .remove(KEY_DESKTOP_NAME)
                .remove(KEY_VERSION)
                .remove(KEY_MODELS)
                .remove(KEY_DEFAULT_MODEL)
                .remove(KEY_SELECTED_MODEL)
                .apply();
    }

    public void saveModels(List<ModelInfo> models) {
        JSONArray array = new JSONArray();
        for (ModelInfo model : models) {
            try {
                JSONObject item = new JSONObject();
                item.put("id", model.id);
                item.put("name", model.name);
                array.put(item);
            } catch (Exception ignored) { }
        }
        prefs.edit().putString(KEY_MODELS, array.toString()).apply();
    }

    public List<ModelInfo> getStoredModels() {
        List<ModelInfo> list = new ArrayList<>();
        try {
            JSONArray array = new JSONArray(prefs.getString(KEY_MODELS, "[]"));
            for (int i = 0; i < array.length(); i++) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (!id.isEmpty()) list.add(new ModelInfo(id, item.optString("name", id)));
            }
        } catch (Exception ignored) { }
        return list;
    }

    public String getSelectedModel() {
        String selected = prefs.getString(KEY_SELECTED_MODEL, "");
        if (!selected.isEmpty()) return selected;
        return getDefaultModel();
    }

    public void setSelectedModel(String id) {
        prefs.edit().putString(KEY_SELECTED_MODEL, id == null ? "" : id).apply();
    }

    public static String normalizeBaseUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        while (value.endsWith("/")) value = value.substring(0, value.length() - 1);
        return value;
    }

    public static final class ModelInfo {
        public final String id;
        public final String name;

        public ModelInfo(String id, String name) {
            this.id = id;
            this.name = (name == null || name.isEmpty()) ? id : name;
        }

        @Override
        public String toString() { return name; }
    }

    public static final class HttpResult {
        public final int code;
        public final String body;

        public HttpResult(int code, String body) {
            this.code = code;
            this.body = body == null ? "" : body;
        }

        public boolean isSuccess() { return code >= 200 && code < 300; }
    }

    public HttpResult claim(String baseUrl, String code) throws IOException {
        JSONObject body = new JSONObject();
        try {
            body.put("code", code);
            body.put("deviceName", appContext.getString(R.string.default_device_name));
            body.put("deviceId", deviceId());
        } catch (Exception e) {
            throw new IOException(e.getMessage());
        }
        return request("POST", normalizeBaseUrl(baseUrl) + "/pair/claim", body.toString(), null, false);
    }

    public HttpResult get(String path) throws IOException {
        return request("GET", path, null, null, true);
    }

    public HttpResult post(String path, String body) throws IOException {
        return request("POST", path, body, null, true);
    }

    public HttpResult put(String path, String body, long baseRev) throws IOException {
        Map<String, String> headers = new HashMap<>();
        headers.put("x-nostroma-base-rev", String.valueOf(baseRev));
        return request("PUT", path, body, headers, true);
    }

    public HttpResult delete(String path) throws IOException {
        return request("DELETE", path, null, null, true);
    }

    public HttpResult request(String method, String pathOrUrl, String body,
                              Map<String, String> extraHeaders, boolean auth) throws IOException {
        String urlText = pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")
                ? pathOrUrl
                : getBaseUrl() + pathOrUrl;
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(urlText).openConnection();
            connection.setRequestMethod(method);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(120000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("X-Nostroma-Client", "Nostroma Android");
            if (auth) {
                String token = getToken();
                if (!token.isEmpty()) connection.setRequestProperty("Authorization", "Bearer " + token);
            }
            if (extraHeaders != null) {
                for (Map.Entry<String, String> entry : extraHeaders.entrySet()) {
                    connection.setRequestProperty(entry.getKey(), entry.getValue());
                }
            }
            if (body != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(bytes);
                }
            }
            int code = connection.getResponseCode();
            InputStream stream = code >= 200 && code < 400
                    ? connection.getInputStream()
                    : connection.getErrorStream();
            return new HttpResult(code, readAll(stream));
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    public List<ModelInfo> fetchModels() throws Exception {
        HttpResult result = get("/v1/models");
        if (!result.isSuccess()) throw new ApiException(result.code, errorMessage(result));
        JSONObject root = new JSONObject(result.body);
        JSONArray data = root.optJSONArray("data");
        List<ModelInfo> models = new ArrayList<>();
        if (data != null) {
            for (int i = 0; i < data.length(); i++) {
                JSONObject item = data.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (id.isEmpty()) continue;
                JSONObject meta = item.optJSONObject("meta");
                String label = meta != null ? meta.optString("label", "") : "";
                if (label.isEmpty()) label = id;
                models.add(new ModelInfo(id, label));
            }
        }
        return models;
    }

    public static String errorMessage(HttpResult result) {
        try {
            JSONObject obj = new JSONObject(result.body);
            String error = obj.optString("error", "");
            if (!error.isEmpty()) return error;
        } catch (Exception ignored) { }
        if (result.body != null && !result.body.trim().isEmpty() && result.body.length() < 300) {
            return result.body.trim();
        }
        return "HTTP " + result.code;
    }

    public static String readAll(InputStream stream) throws IOException {
        if (stream == null) return "";
        StringBuilder builder = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            char[] buffer = new char[4096];
            int read;
            while ((read = reader.read(buffer)) != -1) builder.append(buffer, 0, read);
        }
        return builder.toString();
    }

    public static final class ApiException extends Exception {
        public final int status;
        public ApiException(int status, String message) {
            super(message);
            this.status = status;
        }
    }
}
