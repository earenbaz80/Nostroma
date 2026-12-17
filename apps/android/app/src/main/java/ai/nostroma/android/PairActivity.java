package ai.nostroma.android;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.appcompat.app.AppCompatActivity;

import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** First screen: scan the desktop QR code or enter its address and 6-digit code. */
public class PairActivity extends AppCompatActivity {
    private NostromaClient client;
    private EditText addressInput;
    private EditText codeInput;
    private Button scanButton;
    private Button pairButton;
    private ProgressBar progress;
    private TextView status;
    private ExecutorService executor;
    private boolean working;
    private ActivityResultLauncher<ScanOptions> scanLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        client = new NostromaClient(this);
        if (client.isPaired()) {
            startActivity(new Intent(this, ChatListActivity.class));
            finish();
            return;
        }
        setContentView(R.layout.activity_pair);
        executor = Executors.newSingleThreadExecutor();

        addressInput = findViewById(R.id.addressInput);
        codeInput = findViewById(R.id.codeInput);
        scanButton = findViewById(R.id.scanButton);
        pairButton = findViewById(R.id.pairButton);
        progress = findViewById(R.id.progress);
        status = findViewById(R.id.status);

        scanLauncher = registerForActivityResult(new ScanContract(), result -> {
            if (result.getContents() != null) handleScan(result.getContents());
        });

        scanButton.setOnClickListener(v -> {
            ScanOptions options = new ScanOptions();
            options.setPrompt(getString(R.string.scan_prompt));
            options.setBeepEnabled(false);
            options.setOrientationLocked(false);
            options.setDesiredBarcodeFormats(ScanOptions.QR_CODE);
            scanLauncher.launch(options);
        });

        pairButton.setOnClickListener(v -> {
            String url = addressInput.getText().toString().trim();
            String code = codeInput.getText().toString().trim();
            pair(url, code);
        });
    }

    private void handleScan(String contents) {
        Uri uri = Uri.parse(contents == null ? "" : contents.trim());
        if (!"nostroma".equalsIgnoreCase(uri.getScheme()) || !"pair".equalsIgnoreCase(uri.getHost())) {
            showError("That QR code is not a Nostroma pairing code.");
            return;
        }
        String url = uri.getQueryParameter("url");
        String code = uri.getQueryParameter("code");
        if (url == null || url.trim().isEmpty() || code == null || code.trim().isEmpty()) {
            showError("That pairing code is incomplete. Make a new code on the desktop.");
            return;
        }
        addressInput.setText(url);
        codeInput.setText(code);
        pair(url, code);
    }

    private void pair(String rawUrl, String rawCode) {
        if (working) return;
        final String url = NostromaClient.normalizeBaseUrl(rawUrl);
        final String code = rawCode == null ? "" : rawCode.trim();
        if (!url.startsWith("http://") && !url.startsWith("https://")) {
            showError("Enter the desktop address, starting with http://");
            return;
        }
        if (!code.matches("\\d{6}")) {
            showError("Enter the 6-digit code shown on the desktop.");
            return;
        }
        hideKeyboard();
        setWorking(true);
        status.setText("");

        executor.execute(() -> {
            try {
                NostromaClient.HttpResult result = client.claim(url, code);
                if (!result.isSuccess()) {
                    throw new NostromaClient.ApiException(result.code, NostromaClient.errorMessage(result));
                }
                JSONObject response = new JSONObject(result.body);
                if (response.optString("token", "").isEmpty()) {
                    throw new Exception("The desktop did not return a pairing token.");
                }
                client.savePairing(response, url);
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    startActivity(new Intent(this, ChatListActivity.class));
                    finish();
                });
            } catch (NostromaClient.ApiException e) {
                showErrorLater(e.getMessage());
            } catch (java.io.IOException e) {
                showErrorLater("Couldn't reach the desktop. Check the address and that both devices are on the same Wi-Fi.");
            } catch (Exception e) {
                showErrorLater(e.getMessage() == null ? "Pairing failed. Try again." : e.getMessage());
            } finally {
                runOnUiThread(() -> {
                    if (!isFinishing() && !isDestroyed()) setWorking(false);
                });
            }
        });
    }

    private void showError(String message) {
        status.setText(message);
    }

    private void showErrorLater(String message) {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            status.setText(message == null ? "Pairing failed. Try again." : message);
        });
    }

    private void setWorking(boolean value) {
        working = value;
        pairButton.setEnabled(!value);
        scanButton.setEnabled(!value);
        addressInput.setEnabled(!value);
        codeInput.setEnabled(!value);
        progress.setVisibility(value ? View.VISIBLE : View.GONE);
        pairButton.setText(value ? R.string.pairing : R.string.pair);
    }

    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused == null) return;
        InputMethodManager manager = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (manager != null) manager.hideSoftInputFromWindow(focused.getWindowToken(), 0);
    }

    @Override
    protected void onDestroy() {
        if (executor != null) executor.shutdownNow();
        super.onDestroy();
    }
}
