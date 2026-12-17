package ai.nostroma.android;

import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.ListView;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.DateFormat;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.FormatStyle;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Chats saved on the paired desktop. */
public class ChatListActivity extends AppCompatActivity {
    private NostromaClient client;
    private final List<ChatSummary> chats = new ArrayList<>();
    private ChatListAdapter adapter;
    private ListView listView;
    private TextView status;
    private ProgressBar progress;
    private Button refreshButton;
    private ExecutorService executor;
    private boolean loading;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        client = new NostromaClient(this);
        if (!client.isPaired()) {
            startActivity(new Intent(this, PairActivity.class));
            finish();
            return;
        }
        setContentView(R.layout.activity_chat_list);
        executor = Executors.newSingleThreadExecutor();

        TextView desktopName = findViewById(R.id.desktopName);
        desktopName.setText(client.getDesktopName());
        listView = findViewById(R.id.chatList);
        status = findViewById(R.id.status);
        progress = findViewById(R.id.progress);
        refreshButton = findViewById(R.id.refreshButton);
        Button unpairButton = findViewById(R.id.unpairButton);
        Button newChatButton = findViewById(R.id.newChatButton);

        adapter = new ChatListAdapter();
        listView.setAdapter(adapter);
        listView.setOnItemClickListener((parent, view, position, id) -> {
            ChatSummary chat = chats.get(position);
            Intent intent = new Intent(this, ChatActivity.class);
            intent.putExtra(ChatActivity.EXTRA_CHAT_ID, chat.id);
            intent.putExtra(ChatActivity.EXTRA_TITLE, chat.title);
            startActivity(intent);
        });

        refreshButton.setOnClickListener(v -> loadChats());
        unpairButton.setOnClickListener(v -> confirmUnpair());
        newChatButton.setOnClickListener(v -> startActivity(new Intent(this, ChatActivity.class)));
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (client != null && client.isPaired()) loadChats();
    }

    private void loadChats() {
        if (loading) return;
        loading = true;
        progress.setVisibility(View.VISIBLE);
        refreshButton.setEnabled(false);
        if (chats.isEmpty()) {
            status.setText(R.string.loading);
            status.setVisibility(View.VISIBLE);
        }
        executor.execute(() -> {
            try {
                NostromaClient.HttpResult result = client.get("/mirror/chats");
                if (!result.isSuccess()) {
                    throw new NostromaClient.ApiException(result.code, NostromaClient.errorMessage(result));
                }
                JSONObject root = new JSONObject(result.body);
                JSONArray array = root.optJSONArray("chats");
                List<ChatSummary> next = new ArrayList<>();
                if (array != null) {
                    for (int i = 0; i < array.length(); i++) {
                        JSONObject item = array.optJSONObject(i);
                        if (item == null) continue;
                        String id = item.optString("id", "");
                        if (id.isEmpty()) continue;
                        String title = item.optString("title", "");
                        if (title.trim().isEmpty()) title = getString(R.string.new_conversation);
                        next.add(new ChatSummary(
                                id,
                                item.optLong("rev", 0),
                                title,
                                item.optString("updatedAt", ""),
                                item.optString("createdAt", "")
                        ));
                    }
                }
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    chats.clear();
                    chats.addAll(next);
                    adapter.notifyDataSetChanged();
                    loading = false;
                    progress.setVisibility(View.GONE);
                    refreshButton.setEnabled(true);
                    status.setVisibility(chats.isEmpty() ? View.VISIBLE : View.GONE);
                    status.setText(R.string.no_chats);
                });
            } catch (NostromaClient.ApiException e) {
                showError(e.getMessage());
            } catch (java.io.IOException e) {
                showError(getString(R.string.network_error));
            } catch (Exception e) {
                showError(e.getMessage() == null ? getString(R.string.network_error) : e.getMessage());
            }
        });
    }

    private void showError(String message) {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            loading = false;
            progress.setVisibility(View.GONE);
            refreshButton.setEnabled(true);
            status.setVisibility(View.VISIBLE);
            status.setText(message == null ? getString(R.string.network_error) : message);
        });
    }

    private void confirmUnpair() {
        new AlertDialog.Builder(this)
                .setTitle(R.string.confirm_unpair)
                .setMessage(R.string.confirm_unpair_body)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.unpair, (dialog, which) -> {
                    client.clearPairing();
                    Intent intent = new Intent(this, PairActivity.class);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
                    startActivity(intent);
                    finish();
                })
                .show();
    }

    @Override
    protected void onDestroy() {
        if (executor != null) executor.shutdownNow();
        super.onDestroy();
    }

    private static final class ChatSummary {
        final String id;
        final long rev;
        final String title;
        final String updatedAt;
        final String createdAt;

        ChatSummary(String id, long rev, String title, String updatedAt, String createdAt) {
            this.id = id;
            this.rev = rev;
            this.title = title;
            this.updatedAt = updatedAt;
            this.createdAt = createdAt;
        }
    }

    private static String formatDate(String iso) {
        if (iso == null || iso.trim().isEmpty()) return "";
        try {
            Instant instant = Instant.parse(iso);
            DateTimeFormatter formatter = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
                    .withZone(ZoneId.systemDefault());
            return formatter.format(instant);
        } catch (Exception e) {
            return iso;
        }
    }

    private final class ChatListAdapter extends BaseAdapter {
        @Override public int getCount() { return chats.size(); }
        @Override public Object getItem(int position) { return chats.get(position); }
        @Override public long getItemId(int position) { return position; }

        @Override
        public View getView(int position, View convertView, ViewGroup parent) {
            View row = convertView;
            if (row == null) {
                row = getLayoutInflater().inflate(R.layout.item_chat, parent, false);
            }
            ChatSummary chat = chats.get(position);
            TextView title = row.findViewById(R.id.chatTitle);
            TextView subtitle = row.findViewById(R.id.chatSubtitle);
            title.setText(chat.title);
            String date = formatDate(chat.updatedAt.isEmpty() ? chat.createdAt : chat.updatedAt);
            String revision = getString(R.string.revision, chat.rev);
            String details = date.isEmpty() ? revision : (date + " · " + revision);
            subtitle.setText(details);
            return row;
        }
    }
}
