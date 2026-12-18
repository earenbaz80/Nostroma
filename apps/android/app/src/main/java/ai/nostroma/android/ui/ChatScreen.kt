package ai.nostroma.android.ui

import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Send
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.nostroma.android.ActiveChat
import ai.nostroma.android.AppMode
import ai.nostroma.android.AppViewModel
import ai.nostroma.android.R
import ai.nostroma.android.data.ModelOption
import ai.nostroma.android.data.UiMessage
import java.util.Locale
import kotlin.math.roundToInt

@Composable
fun ChatArea(vm: AppViewModel, expanded: Boolean, onBack: () -> Unit = {}) {
    val chat = vm.activeChat
    if (chat == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.padding(32.dp)
            ) {
                NonoFace(72.dp, mood = if (vm.loadingChat || vm.loadingChats) NonoMood.THINKING else NonoMood.IDLE)
                Spacer(Modifier.height(16.dp))
                Text(
                    stringResource(if (expanded) R.string.choose_chat_lead else R.string.choose_chat),
                    color = NostromaColors.InkMuted,
                    fontSize = 15.sp
                )
            }
        }
        return
    }
    ChatScreen(vm = vm, chat = chat, expanded = expanded, onBack = onBack)
}

@Composable
private fun ChatScreen(vm: AppViewModel, chat: ActiveChat, expanded: Boolean, onBack: () -> Unit) {
    var input by rememberSaveable(chat.id) { mutableStateOf("") }
    var showModels by remember { mutableStateOf(false) }
    var showMenu by remember { mutableStateOf(false) }
    var showSettings by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    val shareText: (String) -> Unit = { text ->
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(intent, null))
    }

    val options: List<ModelOption> = if (vm.mode == AppMode.REMOTE) {
        vm.remoteModels
    } else {
        vm.allLocalModels()
            .filter { vm.isLocalInstalled(it.id) }
            .map { ModelOption(it.id, it.name) }
    }
    val selectedModelId = if (vm.mode == AppMode.REMOTE) vm.selectedRemoteModel else vm.selectedLocalModel
    val selectedModelLabel = options.firstOrNull { it.id == selectedModelId }?.name
        ?: stringResource(R.string.no_model)

    val messages = chat.messages
    val lastLength = messages.lastOrNull()?.content?.length ?: 0
    LaunchedEffect(messages.size, lastLength) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.size - 1)
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier
                .fillMaxWidth()
                .background(NostromaColors.PaperDark)
                .padding(horizontal = 4.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (!expanded) {
                IconButton(onClick = onBack) {
                    Icon(Icons.Default.ArrowBack, stringResource(R.string.back))
                }
            }
            NonoFace(
                size = 32.dp,
                mood = if (vm.generating || vm.modelLoading) NonoMood.THINKING else NonoMood.IDLE
            )
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    chat.title,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    fontWeight = FontWeight.SemiBold,
                    color = NostromaColors.Ink,
                    fontSize = 16.sp
                )
                Text(
                    if (vm.mode == AppMode.REMOTE) vm.desktopName else stringResource(R.string.mode_local),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp
                )
            }
            Box {
                OutlinedButton(
                    onClick = { showModels = true },
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    Text(
                        selectedModelLabel,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.widthIn(max = 110.dp),
                        fontSize = 12.sp
                    )
                    Icon(Icons.Default.ArrowDropDown, null)
                }
                DropdownMenu(expanded = showModels, onDismissRequest = { showModels = false }) {
                    if (options.isEmpty()) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.no_model)) },
                            onClick = { showModels = false }
                        )
                    }
                    for (option in options) {
                        DropdownMenuItem(
                            text = { Text(option.name) },
                            onClick = {
                                if (vm.mode == AppMode.REMOTE) vm.selectRemoteModel(option.id)
                                else vm.selectLocalModel(option.id)
                                showModels = false
                            }
                        )
                    }
                    if (vm.mode == AppMode.LOCAL && vm.localLoaded) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.unload_model)) },
                            onClick = {
                                showModels = false
                                vm.unloadLocalModel()
                            }
                        )
                    }
                }
            }
            Box {
                IconButton(onClick = { showMenu = true }) {
                    Icon(Icons.Default.MoreVert, stringResource(R.string.more))
                }
                DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                    if (!chat.isNew) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.reload)) },
                            onClick = {
                                showMenu = false
                                vm.reloadChat()
                            }
                        )
                    }
                    if (messages.any { it.content.isNotBlank() }) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.export_chat)) },
                            onClick = {
                                showMenu = false
                                shareText(vm.exportChatText())
                            }
                        )
                    }
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.response_settings)) },
                        onClick = {
                            showMenu = false
                            showSettings = true
                        }
                    )
                    if (vm.mode == AppMode.LOCAL && vm.localLoaded) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.unload_model)) },
                            onClick = {
                                showMenu = false
                                vm.unloadLocalModel()
                            }
                        )
                    }
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.delete_chat)) },
                        onClick = {
                            showMenu = false
                            confirmDelete = true
                        }
                    )
                }
            }
        }

        if (vm.modelLoading) {
            LinearProgressIndicator(Modifier.fillMaxWidth(), color = NostromaColors.Amber)
        }
        vm.info?.let { message ->
            Surface(color = NostromaColors.Amber.copy(alpha = 0.25f)) {
                Text(
                    message,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 7.dp),
                    color = NostromaColors.Ink,
                    fontSize = 13.sp
                )
            }
        }
        vm.error?.let { message ->
            Surface(color = NostromaColors.Error.copy(alpha = 0.12f)) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 2.dp, bottom = 2.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        message,
                        modifier = Modifier.weight(1f),
                        color = NostromaColors.Error,
                        fontSize = 13.sp
                    )
                    IconButton(onClick = { vm.clearMessages() }) {
                        Icon(Icons.Default.Close, null, tint = NostromaColors.Error)
                    }
                }
            }
        }

        if (vm.loadingChat) {
            LinearProgressIndicator(Modifier.fillMaxWidth(), color = NostromaColors.Amber)
        }

        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            itemsIndexed(messages, key = { _, message -> message.id }) { index, message ->
                MessageBubble(
                    message = message,
                    celebrate = message.role == "assistant" && index == messages.lastIndex && !vm.generating,
                    canRegenerate = message.role == "assistant" && index == messages.lastIndex && !vm.generating,
                    onCopy = { clipboard.setText(AnnotatedString(message.content)) },
                    onShare = { shareText(message.content) },
                    onQuote = {
                        val quoted = message.content.lines().joinToString("\n") { "> $it" }
                        input = if (input.isBlank()) "$quoted\n\n" else "$quoted\n\n$input"
                    },
                    onEditResend = {
                        vm.editAndResend(message.id)
                    },
                    onRegenerate = { vm.regenerateLast() },
                    onBranch = { vm.branchChat(message.id) }
                )
            }
        }

        val tokensIn = chat.session.optInt("tokensIn", 0)
        val tokensOut = chat.session.optInt("tokensOut", 0)
        if (tokensIn > 0 || tokensOut > 0) {
            Surface(color = NostromaColors.PaperDark) {
                Text(
                    stringResource(R.string.tokens_used, tokensIn, tokensOut),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 2.dp),
                    color = NostromaColors.InkMuted,
                    fontSize = 11.sp
                )
            }
        }

        Surface(color = NostromaColors.PaperDark) {
            Row(
                Modifier.fillMaxWidth().padding(8.dp),
                verticalAlignment = Alignment.Bottom
            ) {
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text(stringResource(R.string.message_hint)) },
                    maxLines = 6,
                    enabled = !vm.modelLoading,
                    shape = RoundedCornerShape(14.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedContainerColor = NostromaColors.Surface,
                        unfocusedContainerColor = NostromaColors.Surface,
                        focusedBorderColor = NostromaColors.AmberDark,
                        unfocusedBorderColor = NostromaColors.Line
                    )
                )
                Spacer(Modifier.width(8.dp))
                if (vm.generating) {
                    OutlinedButton(
                        onClick = { vm.stopGeneration() },
                        modifier = Modifier.height(54.dp)
                    ) {
                        Text(stringResource(R.string.stop))
                    }
                } else {
                    Button(
                        onClick = {
                            val text = input
                            if (text.isNotBlank()) {
                                vm.send(text)
                                input = ""
                            }
                        },
                        enabled = input.isNotBlank() && !vm.modelLoading,
                        modifier = Modifier.height(54.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = NostromaColors.Amber,
                            contentColor = NostromaColors.Ink
                        )
                    ) {
                        Icon(Icons.Default.Send, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text(stringResource(R.string.send))
                    }
                }
            }
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text(stringResource(R.string.delete_chat_title)) },
            text = { Text(stringResource(R.string.delete_chat_body)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    vm.deleteChat()
                }) { Text(stringResource(R.string.delete), color = NostromaColors.Error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = false }) { Text(stringResource(R.string.cancel)) }
            }
        )
    }

    if (showSettings) {
        ResponseSettingsDialog(
            initialTemperature = vm.temperature,
            initialTopP = vm.topP,
            initialMaxTokens = vm.maxTokens,
            maxTokensLimit = if (vm.mode == AppMode.LOCAL) vm.localContext else null,
            onDismiss = { showSettings = false },
            onSave = { temperature, topP, maxTokens ->
                vm.updateGenerationSettings(temperature, topP, maxTokens)
                showSettings = false
            }
        )
    }
}

@Composable
private fun ResponseSettingsDialog(
    initialTemperature: Float,
    initialTopP: Float,
    initialMaxTokens: Int,
    maxTokensLimit: Int?,
    onDismiss: () -> Unit,
    onSave: (Float, Float, Int) -> Unit
) {
    var temperature by remember { mutableStateOf(initialTemperature) }
    var topP by remember { mutableStateOf(initialTopP) }
    var maxTokensText by remember {
        val effective = if (maxTokensLimit != null) initialMaxTokens.coerceAtMost(maxTokensLimit) else initialMaxTokens
        mutableStateOf(effective.toString())
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.response_settings)) },
        text = {
            Column {
                Text(
                    stringResource(R.string.temperature) + ": " + String.format(Locale.US, "%.2f", temperature),
                    color = NostromaColors.Ink,
                    fontSize = 13.sp
                )
                Slider(
                    value = temperature,
                    onValueChange = { temperature = (it * 100).roundToInt() / 100f },
                    valueRange = 0f..2f,
                    steps = 19
                )
                Text(
                    stringResource(R.string.top_p) + ": " + String.format(Locale.US, "%.2f", topP),
                    color = NostromaColors.Ink,
                    fontSize = 13.sp
                )
                Slider(
                    value = topP,
                    onValueChange = { topP = (it * 100).roundToInt() / 100f },
                    valueRange = 0.05f..1f,
                    steps = 18
                )
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = maxTokensText,
                    onValueChange = { value ->
                        val digits = value.filter { it.isDigit() }.take(5)
                        val parsed = digits.toIntOrNull()
                        maxTokensText = if (maxTokensLimit != null && parsed != null && parsed > maxTokensLimit) {
                            maxTokensLimit.toString()
                        } else {
                            digits
                        }
                    },
                    label = { Text(stringResource(R.string.max_tokens)) },
                    supportingText = maxTokensLimit?.let { limit ->
                        { Text(stringResource(R.string.max_tokens_limit, limit)) }
                    },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val tokens = maxTokensText.toIntOrNull() ?: return@TextButton
                    val effective = if (maxTokensLimit != null) {
                        tokens.coerceIn(32, maxTokensLimit)
                    } else {
                        tokens.coerceIn(32, 8192)
                    }
                    onSave(temperature, topP, effective)
                },
                enabled = maxTokensText.toIntOrNull()?.let { tokens ->
                    val upper = maxTokensLimit ?: 8192
                    tokens in 32..upper
                } == true
            ) { Text(stringResource(R.string.save)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
        }
    )
}

@Composable
private fun MessageBubble(
    message: UiMessage,
    celebrate: Boolean,
    canRegenerate: Boolean,
    onCopy: () -> Unit,
    onShare: () -> Unit,
    onQuote: () -> Unit,
    onEditResend: () -> Unit,
    onRegenerate: () -> Unit,
    onBranch: () -> Unit
) {
    val isUser = message.role == "user"
    var menu by remember(message.id) { mutableStateOf(false) }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Bottom
    ) {
        if (!isUser) {
            val mood = when {
                message.streaming -> NonoMood.THINKING
                celebrate -> NonoMood.DONE
                else -> NonoMood.IDLE
            }
            NonoFace(size = 26.dp, mood = mood)
            Spacer(Modifier.width(6.dp))
        }
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = if (isUser) NostromaColors.Amber.copy(alpha = 0.42f) else NostromaColors.Surface,
            border = if (isUser) null else BorderStroke(1.dp, NostromaColors.Line),
            modifier = Modifier.widthIn(max = 640.dp)
        ) {
            Column(Modifier.padding(start = 12.dp, end = 4.dp, top = 10.dp, bottom = 10.dp)) {
                if (message.streaming && message.content.isEmpty()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        NonoFace(size = 26.dp, mood = NonoMood.THINKING)
                        Spacer(Modifier.width(8.dp))
                        Text(
                            stringResource(R.string.thinking),
                            color = NostromaColors.InkMuted,
                            fontSize = 14.sp
                        )
                    }
                } else {
                    Row(verticalAlignment = Alignment.Top) {
                        Box(Modifier.weight(1f, fill = false)) {
                            SelectionContainer {
                                MarkdownText(
                                    source = message.content,
                                    modifier = Modifier.padding(end = 6.dp)
                                )
                            }
                        }
                        if (!message.streaming) {
                            Box {
                                IconButton(
                                    onClick = { menu = true },
                                    modifier = Modifier.size(28.dp)
                                ) {
                                    Icon(
                                        Icons.Default.MoreVert,
                                        stringResource(R.string.chat_actions),
                                        tint = NostromaColors.InkMuted,
                                        modifier = Modifier.size(16.dp)
                                    )
                                }
                                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                    DropdownMenuItem(
                                        text = { Text(stringResource(R.string.copy)) },
                                        onClick = {
                                            menu = false
                                            onCopy()
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text(stringResource(R.string.share)) },
                                        onClick = {
                                            menu = false
                                            onShare()
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text(stringResource(R.string.quote)) },
                                        onClick = {
                                            menu = false
                                            onQuote()
                                        }
                                    )
                                    if (isUser) {
                                        DropdownMenuItem(
                                            text = { Text(stringResource(R.string.edit_resend)) },
                                            onClick = {
                                                menu = false
                                                onEditResend()
                                            }
                                        )
                                    }
                                    if (!isUser && canRegenerate) {
                                        DropdownMenuItem(
                                            text = { Text(stringResource(R.string.ask_again)) },
                                            onClick = {
                                                menu = false
                                                onRegenerate()
                                            }
                                        )
                                    }
                                    DropdownMenuItem(
                                        text = { Text(stringResource(R.string.branch)) },
                                        onClick = {
                                            menu = false
                                            onBranch()
                                        }
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
