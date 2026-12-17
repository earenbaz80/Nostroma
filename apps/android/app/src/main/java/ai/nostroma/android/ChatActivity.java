package ai.nostroma.android;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ListView;
import android.widget.PopupMenu;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;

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
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One desktop chat: reads its JSON, streams a reply from the desktop model and writes it back. */
public class ChatActivity extends AppCompatActivity {
    public static final String EXTRA_CHAT_ID = "chatId";
    public static final String EXTRA_TITLE = "title";

    private NostromaClient client;
    private String chatId;
    private boolean newChat;
    private long baseRev = 0;
    private JSONObject session;
    private String chatTitle = "";
    private String selectedModel = "";

    private final List<ChatMessage> messages = new ArrayList<>();
    private final List<NostromaClient.ModelInfo> models = new ArrayList<>();
    private MessageAdapter messageAdapter;
    private ArrayAdapter<String> modelAdapter;

    private ListView messageList;
    private EditText input;
    private Button sendButton;
    private Spinner modelSpinner;
    private TextView status;
    private TextView titleView;

    private ExecutorService executor;
    private HttpURLConnection activeStream;
    private boolean sending;
    private volatile boolean destroyed;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        client = new NostromaClient(this);
        if (!client.isPaired()) {
            startActivity(new Intent(this, PairActivity.class));
            finish();
            return;
        }
        setContentView(R.layout.activity_chat);
        executor = Executors.newSingleThreadExecutor();

        titleView = findViewById(R.id.chatTitle);
        messageList = findViewById(R.id.messageList);
        input = findViewById(R.id.input);
        sendButton = findViewById(R.id.sendButton);
        modelSpinner = findViewById(R.id.modelSpinner);
        status = findViewById(R.id.status);
        Button backButton = findViewById(R.id.backButton);
        Button menuButton = findViewById(R.id.menuButton);

        messageAdapter = new MessageAdapter();
        messageList.setAdapter(messageAdapter);
        modelAdapter = new ArrayAdapter<>(this, android.R.layout.simple_spinner_item, new ArrayList<>());
        modelAdapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        modelSpinner.setAdapter(modelAdapter);
        modelSpinner.setOnItemSelectedListener(new android.widget.AdapterView.OnItemSelectedListener() {
            @Override public void onNothingSelected(android.widget.AdapterView<?> parent) { }
            @Override public void onItemSelected(android.widget.AdapterView<?> parent, View view, int position, long id) {
                if (position >= 0 && position < models.size()) {
                    selectedModel = models.get(position).id;
                    client.setSelectedModel(selectedModel);
                    if (status.getText().toString().equals(getString(R.string.no_model))) hideStatus();
                }
            }
        });

        backButton.setOnClickListener(v -> finish());
        sendButton.setOnClickListener(v -> send());
        menuButton.setOnClickListener(this::showMenu);

        Intent intent = getIntent();
        chatId = intent.getStringExtra(EXTRA_CHAT_ID);
        newChat = chatId == null || chatId.trim().isEmpty();
        if (newChat) {
            chatId = "and_" + System.currentTimeMillis() + "_" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
            chatTitle = getString(R.string.new_chat);
            createNewSession();
            setTitleView(chatTitle);
            loadModels();
        } else {
            chatTitle = intent.getStringExtra(EXTRA_TITLE);
            if (chatTitle == null || chatTitle.trim().isEmpty()) chatTitle = getString(R.string.chat);
            setTitleView(chatTitle);
            loadModels();
            loadChat();
        }
    }

    private void createNewSession() {
        session = new JSONObject();
        try {
            String now = Instant.now().toString();
            session.put("id", chatId);
            session.put("title", getString(R.string.new_chat));
            session.put("defaultTitle", true);
            session.put("updatedAt", now);
            session.put("createdAt", now);
            session.put("messages", new JSONArray());
            session.put("workspace", "");
            session.put("tokensIn", 0);
            session.put("tokensOut", 0);
        } catch (Exception e) {
            showError(e.getMessage() == null ? getString(R.string.create_chat_error) : e.getMessage());
        }
    }

    private void setTitleView(String title) {
        chatTitle = title == null || title.trim().isEmpty() ? getString(R.string.new_chat) : title;
        titleView.setText(chatTitle);
    }

    private boolean isDefaultTitle(String title) {
        return title == null || title.trim().isEmpty()
                || getString(R.string.new_chat).equals(title)
                || getString(R.string.new_conversation).equals(title)
                || "New chat".equals(title) || "New conversation".equals(title);
    }

    private void loadChat() {
        showStatus(getString(R.string.loading));
        executor.execute(() -> {
            try {
                NostromaClient.HttpResult result = client.get("/mirror/chats/" + Uri.encode(chatId));
                if (!result.isSuccess()) {
                    throw new NostromaClient.ApiException(result.code, NostromaClient.errorMessage(result));
                }
                JSONObject root = new JSONObject(result.body);
                JSONObject loaded = root.optJSONObject("session");
                if (loaded == null) throw new Exception(getString(R.string.empty_chat_error));
                long rev = root.optLong("rev", 0);
                runOnUiThread(() -> {
                    if (destroyed || isFinishing() || isDestroyed()) return;
                    session = loaded;
                    baseRev = rev;
                    newChat = false;
                    try {
                        String title = session.optString("title", "");
                        setTitleView(title.isEmpty() ? getString(R.string.chat) : title);
                    } catch (Exception ignored) { }
                    rebuildMessages();
                    hideStatus();
                });
            } catch (NostromaClient.ApiException e) {
                showError(e.getMessage());
            } catch (IOException e) {
                showError(getString(R.string.network_error));
            } catch (Exception e) {
                showError(e.getMessage() == null ? getString(R.string.network_error) : e.getMessage());
            }
        });
    }

    private void rebuildMessages() {
        messages.clear();
        if (session != null) {
            JSONArray array = session.optJSONArray("messages");
            if (array != null) {
                for (int i = 0; i < array.length(); i++) {
                    JSONObject raw = array.optJSONObject(i);
                    if (raw == null) continue;
                    String role = raw.optString("role", "");
                    String content = raw.optString("content", "");
                    if (!"user".equals(role) && !"assistant".equals(role)) continue;
                    if (content.isEmpty()) continue;
                    messages.add(new ChatMessage(raw, role, content));
                }
            }
        }
        messageAdapter.notifyDataSetChanged();
        scrollToBottom();
    }

    private void loadModels() {
        List<NostromaClient.ModelInfo> stored = client.getStoredModels();
        models.clear();
        models.addAll(stored);
        selectedModel = client.getSelectedModel();
        applyModelsToSpinner();

        executor.execute(() -> {
            try {
                List<NostromaClient.ModelInfo> fresh = client.fetchModels();
                runOnUiThread(() -> {
                    if (destroyed || isFinishing() || isDestroyed()) return;
                    if (!fresh.isEmpty()) {
                        models.clear();
                        models.addAll(fresh);
                        client.saveModels(fresh);
                        boolean keep = false;
                        for (NostromaClient.ModelInfo model : fresh) {
                            if (model.id.equals(selectedModel)) keep = true;
                        }
                        if (!keep) {
                            selectedModel = client.getDefaultModel();
                            for (NostromaClient.ModelInfo model : fresh) {
                                if (model.id.equals(selectedModel)) keep = true;
                            }
                            if (!keep) selectedModel = fresh.get(0).id;
                            client.setSelectedModel(selectedModel);
                        }
                        applyModelsToSpinner();
                    } else {
                        models.clear();
                        client.saveModels(models);
                        selectedModel = "";
                        applyModelsToSpinner();
                    }
                });
            } catch (Exception ignored) {
                // Keep the stored models if the desktop is momentarily unreachable.
            }
        });
    }

    private void applyModelsToSpinner() {
        List<String> labels = new ArrayList<>();
        if (models.isEmpty()) {
            labels.add(getString(R.string.no_models));
            selectedModel = "";
        } else {
            int selectedIndex = 0;
            for (int i = 0; i < models.size(); i++) {
                labels.add(models.get(i).name);
                if (models.get(i).id.equals(selectedModel)) selectedIndex = i;
            }
            modelAdapter.clear();
            modelAdapter.addAll(labels);
            modelAdapter.notifyDataSetChanged();
            modelSpinner.setEnabled(true);
            modelSpinner.setSelection(selectedIndex, false);
            selectedModel = models.get(selectedIndex).id;
            client.setSelectedModel(selectedModel);
            return;
        }
        modelAdapter.clear();
        modelAdapter.addAll(labels);
        modelAdapter.notifyDataSetChanged();
        modelSpinner.setEnabled(false);
    }

    private void send() {
        if (sending) return;
        if (session == null) {
            showError(getString(R.string.chat_still_loading));
            return;
        }
        if (selectedModel == null || selectedModel.isEmpty()) {
            showError(getString(R.string.no_model));
            return;
        }
        String text = input.getText().toString().trim();
        if (text.isEmpty()) return;

        input.setText("");
        hideKeyboard();
        sending = true;
        sendButton.setEnabled(false);
        sendButton.setText(R.string.sending);
        hideStatus();

        try {
            JSONArray array = session.optJSONArray("messages");
            if (array == null) {
                array = new JSONArray();
                session.put("messages", array);
            }

            JSONObject userRaw = newMessage("user", text, null);
            array.put(userRaw);
            ChatMessage userMessage = new ChatMessage(userRaw, "user", text);
            messages.add(userMessage);

            String title = session.optString("title", "");
            boolean shouldName = newChat || isDefaultTitle(title)
                    || session.optBoolean("defaultTitle", false);
            if (shouldName) {
                String nextTitle = text.replace('\n', ' ').trim();
                if (nextTitle.length() > 60) nextTitle = nextTitle.substring(0, 60).trim() + "…";
                if (nextTitle.isEmpty()) nextTitle = getString(R.string.chat);
                session.put("title", nextTitle);
                session.put("defaultTitle", false);
                setTitleView(nextTitle);
            }
            newChat = false;

            JSONObject assistantRaw = newMessage("assistant", "", selectedModel);
            array.put(assistantRaw);
            ChatMessage assistantMessage = new ChatMessage(assistantRaw, "assistant", "");
            assistantMessage.streaming = true;
            messages.add(assistantMessage);
            messageAdapter.notifyDataSetChanged();
            scrollToBottom();

            JSONArray requestMessages = new JSONArray();
            for (int i = 0; i < array.length() - 1; i++) {
                JSONObject item = array.optJSONObject(i);
                if (item == null) continue;
                String role = item.optString("role", "");
                String content = item.optString("content", "");
                if (!"user".equals(role) && !"assistant".equals(role)) continue;
                if (content.isEmpty()) continue;
                JSONObject wire = new JSONObject();
                wire.put("role", role);
                wire.put("content", content);
                requestMessages.put(wire);
            }
            JSONObject body = new JSONObject();
            body.put("model", selectedModel);
            body.put("messages", requestMessages);
            body.put("stream", true);

            final int assistantIndex = array.length() - 1;
            final JSONObject finalAssistantRaw = assistantRaw;
            final ChatMessage finalAssistantMessage = assistantMessage;
            final String modelId = selectedModel;
            executor.execute(() -> streamReply(body.toString(), finalAssistantRaw, finalAssistantMessage, assistantIndex, modelId));
        } catch (Exception e) {
            sending = false;
            sendButton.setEnabled(true);
            sendButton.setText(R.string.send);
            showError(e.getMessage() == null ? getString(R.string.send_error) : e.getMessage());
        }
    }

    private JSONObject newMessage(String role, String content, String model) throws Exception {
        JSONObject item = new JSONObject();
        item.put("id", "msg_" + UUID.randomUUID().toString());
        item.put("role", role);
        item.put("content", content);
        item.put("at", Instant.now().toString());
        if (model != null && !model.isEmpty()) item.put("model", model);
        return item;
    }

    private void streamReply(String requestBody, JSONObject assistantRaw, ChatMessage assistantMessage,
                             int assistantIndex, String modelId) {
        HttpURLConnection connection = null;
        int tokensInDelta = 0;
        int tokensOutDelta = 0;
        StringBuilder content = new StringBuilder();
        try {
            URL url = new URL(client.getBaseUrl() + "/v1/chat/completions");
            connection = (HttpURLConnection) url.openConnection();
            activeStream = connection;
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(180000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("Accept", "text/event-stream");
            connection.setRequestProperty("Authorization", "Bearer " + client.getToken());
            connection.setRequestProperty("X-Nostroma-Client", "Nostroma Android");
            byte[] bytes = requestBody.getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(bytes);
            }
            if (destroyed) return;
            int code = connection.getResponseCode();
            if (code < 200 || code >= 300) {
                InputStream errorStream = connection.getErrorStream();
                String errorBody = NostromaClient.readAll(errorStream);
                throw new NostromaClient.ApiException(code,
                        NostromaClient.errorMessage(new NostromaClient.HttpResult(code, errorBody)));
            }
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while (!destroyed && (line = reader.readLine()) != null) {
                    if (!line.startsWith("data:")) continue;
                    String data = line.substring(5).trim();
                    if (data.isEmpty()) continue;
                    if ("[DONE]".equals(data)) break;
                    JSONObject chunk;
                    try {
                        chunk = new JSONObject(data);
                    } catch (Exception parseError) {
                        continue;
                    }
                    JSONObject usage = chunk.optJSONObject("usage");
                    if (usage != null) {
                        if (usage.has("prompt_tokens") && !usage.isNull("prompt_tokens")) {
                            tokensInDelta = usage.optInt("prompt_tokens", tokensInDelta);
                        }
                        if (usage.has("completion_tokens") && !usage.isNull("completion_tokens")) {
                            tokensOutDelta = usage.optInt("completion_tokens", tokensOutDelta);
                        }
                    }
                    JSONArray choices = chunk.optJSONArray("choices");
                    if (choices == null || choices.length() == 0) continue;
                    JSONObject choice = choices.optJSONObject(0);
                    if (choice == null) continue;
                    JSONObject delta = choice.optJSONObject("delta");
                    if (delta == null) continue;
                    String piece = delta.optString("content", "");
                    if (piece.isEmpty()) continue;
                    content.append(piece);
                    final String snapshot = content.toString();
                    runOnUiThread(() -> {
                        if (destroyed || isFinishing() || isDestroyed()) return;
                        assistantMessage.content = snapshot;
                        try {
                            assistantRaw.put("content", snapshot);
                        } catch (Exception ignored) { }
                        messageAdapter.notifyDataSetChanged();
                        scrollToBottom();
                    });
                }
            }
            if (destroyed) return;
            if (content.length() == 0) throw new Exception(getString(R.string.no_answer_error));
            assistantRaw.put("content", content.toString());
            assistantRaw.put("at", Instant.now().toString());
            assistantRaw.put("model", modelId);
            assistantRaw.remove("streaming");
            session.put("updatedAt", Instant.now().toString());
            if (tokensInDelta > 0) session.put("tokensIn", session.optInt("tokensIn", 0) + tokensInDelta);
            if (tokensOutDelta > 0) session.put("tokensOut", session.optInt("tokensOut", 0) + tokensOutDelta);
            assistantMessage.streaming = false;
            saveAfterSend(true);
        } catch (Exception e) {
            if (destroyed) return;
            final String message = e instanceof NostromaClient.ApiException
                    ? e.getMessage()
                    : (e instanceof IOException ? getString(R.string.network_error)
                    : (e.getMessage() == null ? getString(R.string.reply_failed_error) : e.getMessage()));
            boolean removed = false;
            if (content.length() > 0) {
                try {
                    assistantRaw.put("content", content.toString());
                    assistantRaw.put("at", Instant.now().toString());
                    assistantRaw.put("model", modelId);
                    assistantRaw.remove("streaming");
                    session.put("updatedAt", Instant.now().toString());
                } catch (Exception ignored) { }
            } else {
                try {
                    JSONArray array = session.optJSONArray("messages");
                    if (array != null && assistantIndex >= 0 && assistantIndex < array.length()) {
                        array.remove(assistantIndex);
                        removed = true;
                    }
                    session.put("updatedAt", Instant.now().toString());
                } catch (Exception ignored) { }
            }
            final boolean placeholderRemoved = removed || content.length() == 0;
            runOnUiThread(() -> {
                if (destroyed || isFinishing() || isDestroyed()) return;
                if (placeholderRemoved) {
                    messages.remove(assistantMessage);
                    messageAdapter.notifyDataSetChanged();
                }
                showError(message);
            });
            saveAfterSend(false);
        } finally {
            if (activeStream == connection) activeStream = null;
            if (connection != null) connection.disconnect();
        }
    }

    private void saveAfterSend(boolean fromStream) {
        boolean saved;
        String conflictMessage = null;
        boolean reloadOnConflict = false;
        try {
            NostromaClient.HttpResult result = client.put("/mirror/chats/" + Uri.encode(chatId), session.toString(), baseRev);
            if (result.isSuccess()) {
                JSONObject savedRoot = new JSONObject(result.body);
                baseRev = savedRoot.optLong("rev", baseRev);
                saved = true;
            } else if (result.code == 409) {
                JSONObject error = new JSONObject(result.body);
                conflictMessage = error.optString("error", getString(R.string.chat_changed_error));
                reloadOnConflict = true;
                saved = false;
            } else {
                throw new NostromaClient.ApiException(result.code, NostromaClient.errorMessage(result));
            }
        } catch (NostromaClient.ApiException e) {
            saved = false;
            conflictMessage = e.getMessage();
            if (e.status == 409) reloadOnConflict = true;
        } catch (IOException e) {
            saved = false;
            conflictMessage = getString(R.string.network_error);
        } catch (Exception e) {
            saved = false;
            conflictMessage = e.getMessage() == null ? getString(R.string.save_chat_error) : e.getMessage();
        }

        final boolean ok = saved;
        final String finalConflict = conflictMessage;
        final boolean shouldReload = reloadOnConflict;
        runOnUiThread(() -> {
            if (destroyed || isFinishing() || isDestroyed()) return;
            sending = false;
            sendButton.setEnabled(true);
            sendButton.setText(R.string.send);
            if (ok) {
                hideStatus();
            } else if (finalConflict != null) {
                showError(finalConflict);
                if (shouldReload || finalConflict.toLowerCase().contains("changed") || finalConflict.toLowerCase().contains("conflict")) {
                    loadChat();
                }
            }
        });
    }

    private void showMenu(View anchor) {
        PopupMenu menu = new PopupMenu(this, anchor);
        if (!newChat && baseRev > 0) menu.getMenu().add(0, 1, 0, R.string.reload);
        if (!newChat || baseRev > 0) menu.getMenu().add(0, 2, 1, R.string.delete_chat);
        menu.setOnMenuItemClickListener(item -> {
            if (item.getItemId() == 1) {
                loadChat();
                return true;
            }
            if (item.getItemId() == 2) {
                confirmDelete();
                return true;
            }
            return false;
        });
        menu.show();
    }

    private void confirmDelete() {
        new AlertDialog.Builder(this)
                .setTitle(R.string.confirm_delete)
                .setMessage(R.string.confirm_delete_body)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.delete, (dialog, which) -> deleteChat())
                .show();
    }

    private void deleteChat() {
        if (newChat && baseRev == 0) {
            finish();
            return;
        }
        executor.execute(() -> {
            try {
                NostromaClient.HttpResult result = client.delete("/mirror/chats/" + Uri.encode(chatId));
                if (!result.isSuccess()) {
                    throw new NostromaClient.ApiException(result.code, NostromaClient.errorMessage(result));
                }
                runOnUiThread(() -> {
                    if (destroyed || isFinishing() || isDestroyed()) return;
                    Toast.makeText(this, R.string.chat_deleted, Toast.LENGTH_SHORT).show();
                    finish();
                });
            } catch (NostromaClient.ApiException e) {
                showError(e.getMessage());
            } catch (IOException e) {
                showError(getString(R.string.network_error));
            } catch (Exception e) {
                showError(e.getMessage() == null ? getString(R.string.delete_chat_error) : e.getMessage());
            }
        });
    }

    private void showStatus(String message) {
        runOnUiThread(() -> {
            if (destroyed || isFinishing() || isDestroyed()) return;
            status.setText(message);
            status.setVisibility(View.VISIBLE);
        });
    }

    private void showError(String message) {
        runOnUiThread(() -> {
            if (destroyed || isFinishing() || isDestroyed()) return;
            status.setText(message == null ? getString(R.string.generic_error) : message);
            status.setVisibility(View.VISIBLE);
        });
    }

    private void hideStatus() {
        runOnUiThread(() -> {
            if (destroyed || isFinishing() || isDestroyed()) return;
            status.setVisibility(View.GONE);
        });
    }

    private void scrollToBottom() {
        if (messages.isEmpty()) return;
        final int last = messages.size() - 1;
        messageList.post(() -> {
            if (destroyed || isFinishing() || isDestroyed()) return;
            messageList.setSelection(last);
            // setSelection puts the top of a tall item at the top of the list.
            // Shift it up so the end of a long reply stays visible while it streams.
            messageList.post(() -> {
                if (destroyed || isFinishing() || isDestroyed()) return;
                int index = last - messageList.getFirstVisiblePosition();
                if (index < 0 || index >= messageList.getChildCount()) return;
                View child = messageList.getChildAt(index);
                if (child == null) return;
                int viewport = messageList.getHeight() - messageList.getPaddingTop() - messageList.getPaddingBottom();
                int overflow = child.getHeight() - viewport;
                if (overflow > 0) messageList.setSelectionFromTop(last, -overflow);
            });
        });
    }

    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused == null) return;
        InputMethodManager manager = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (manager != null) manager.hideSoftInputFromWindow(focused.getWindowToken(), 0);
    }

    @Override
    protected void onDestroy() {
        destroyed = true;
        if (activeStream != null) {
            try { activeStream.disconnect(); } catch (Exception ignored) { }
        }
        if (executor != null) executor.shutdownNow();
        super.onDestroy();
    }

    private static final class ChatMessage {
        final JSONObject raw;
        final String role;
        String content;
        boolean streaming;

        ChatMessage(JSONObject raw, String role, String content) {
            this.raw = raw;
            this.role = role;
            this.content = content;
        }
    }

    private final class MessageAdapter extends BaseAdapter {
        @Override public int getCount() { return messages.size(); }
        @Override public Object getItem(int position) { return messages.get(position); }
        @Override public long getItemId(int position) { return position; }
        @Override public int getViewTypeCount() { return 2; }

        @Override
        public int getItemViewType(int position) {
            return "user".equals(messages.get(position).role) ? 0 : 1;
        }

        @Override
        public View getView(int position, View convertView, ViewGroup parent) {
            ChatMessage message = messages.get(position);
            boolean user = "user".equals(message.role);
            int layout = user ? R.layout.item_message_user : R.layout.item_message_assistant;
            View row = convertView;
            if (row == null) row = getLayoutInflater().inflate(layout, parent, false);
            TextView text = row.findViewById(R.id.messageText);
            String content = message.content == null ? "" : message.content;
            if (content.isEmpty() && message.streaming) content = "…";
            text.setText(content);
            return row;
        }
    }
}
