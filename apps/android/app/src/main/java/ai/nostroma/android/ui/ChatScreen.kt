package ai.nostroma.android.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import ai.nostroma.android.ActiveChat
import ai.nostroma.android.AppMode
import ai.nostroma.android.AppViewModel
import ai.nostroma.android.R
import ai.nostroma.android.data.ModelOption
import ai.nostroma.android.data.UiMessage
import ai.nostroma.android.data.UiTool
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale
import kotlin.math.roundToInt

private data class ChatModeChoice(
    val id: String,
    val labelRes: Int,
    val hintRes: Int,
    val icon: ImageVector
)

private val chatModeChoices = listOf(
    ChatModeChoice("manual", R.string.mode_build, R.string.mode_build_hint, Icons.Default.Build),
    ChatModeChoice("plan", R.string.mode_plan, R.string.mode_plan_hint, Icons.Default.List),
    ChatModeChoice("mission", R.string.mode_mission, R.string.mode_mission_hint, Icons.Default.Star),
    ChatModeChoice("bypass", R.string.mode_bypass, R.string.mode_bypass_hint, Icons.Default.Build)
)

private fun speechTranscript(bundle: Bundle?): String {
    val results = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return ""
    return results.joinToString(" ") { it.trim() }.trim()
}

private fun mergeDictation(base: String, transcript: String): String {
    if (transcript.isEmpty()) return base
    if (base.isEmpty()) return transcript
    return if (base.last().isWhitespace()) base + transcript else "$base $transcript"
}

private fun dictationErrorMessage(context: Context, error: Int): String = when (error) {
    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> context.getString(R.string.dictation_permission_denied)
    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER ->
        context.getString(R.string.dictation_network)
    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> context.getString(R.string.dictation_no_speech)
    SpeechRecognizer.ERROR_AUDIO -> context.getString(R.string.dictation_audio)
    else -> context.getString(R.string.dictation_failed)
}

@Composable
fun ChatArea(
    vm: AppViewModel,
    expanded: Boolean,
    onBack: (() -> Unit)? = null,
    onToggleWorkbench: (() -> Unit)? = null,
    onOpenSidebar: (() -> Unit)? = null,
    onOpenModels: (() -> Unit)? = null
) {
    val chat = vm.activeChat
    if (chat == null) {
        EmptyChatScreen(vm = vm, onToggleWorkbench = onToggleWorkbench, onOpenSidebar = onOpenSidebar)
        return
    }
    ChatScreen(
        vm = vm,
        chat = chat,
        expanded = expanded,
        onToggleWorkbench = onToggleWorkbench,
        onOpenSidebar = onOpenSidebar
    )
}

@Composable
private fun EmptyChatScreen(
    vm: AppViewModel,
    onToggleWorkbench: (() -> Unit)?,
    onOpenSidebar: (() -> Unit)?
) {
    Column(Modifier.fillMaxSize().background(NostromaColors.Paper)) {
        DesktopChatToolbar(
            vm = vm,
            title = stringResource(R.string.new_chat),
            onOpenSidebar = onOpenSidebar,
            onToggleWorkbench = onToggleWorkbench
        )
        vm.info?.let { message ->
            Surface(color = NostromaColors.AmberTint) {
                Text(
                    message,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 7.dp),
                    color = NostromaColors.Ink,
                    fontSize = 12.sp
                )
            }
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            WorldBackground()
            Column(
                Modifier.align(Alignment.Center).padding(28.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                NostromaBrand(markSize = 27.dp)
                Spacer(Modifier.height(14.dp))
                Text(
                    stringResource(R.string.choose_chat),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    lineHeight = 19.sp
                )
                Spacer(Modifier.height(16.dp))
                Button(
                    onClick = { vm.newChat() },
                    shape = RectangleShape,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = NostromaColors.Amber,
                        contentColor = NostromaColors.OnAmber
                    ),
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    modifier = Modifier.height(38.dp)
                ) {
                    Text(stringResource(R.string.new_chat), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@Composable
private fun WorldBackground() {
    Image(
        painter = painterResource(
            if (NostromaColors.dark) R.drawable.world_network_dark else R.drawable.world_network
        ),
        contentDescription = null,
        contentScale = ContentScale.Crop,
        alignment = BiasAlignment(0f, -0.15f),
        modifier = Modifier.fillMaxSize()
    )
    Box(
        Modifier
            .fillMaxSize()
            .background(NostromaColors.Paper.copy(alpha = if (NostromaColors.dark) 0.56f else 0.70f))
    )
}

@Composable
private fun ThemeToggleIcon() {
    val tint = NostromaColors.InkMuted
    val dark = NostromaColors.dark
    Canvas(Modifier.size(19.dp)) {
        val w = size.width
        val h = size.height
        val c = Offset(w / 2f, h / 2f)
        if (dark) {
            drawCircle(tint, radius = w * 0.22f, center = c, style = androidx.compose.ui.graphics.drawscope.Stroke(width = w * 0.085f))
            for (i in 0 until 8) {
                val angle = Math.toRadians((i * 45).toDouble())
                val dx = kotlin.math.cos(angle).toFloat()
                val dy = kotlin.math.sin(angle).toFloat()
                drawLine(
                    tint,
                    Offset(c.x + dx * w * 0.34f, c.y + dy * w * 0.34f),
                    Offset(c.x + dx * w * 0.45f, c.y + dy * w * 0.45f),
                    strokeWidth = w * 0.085f,
                    cap = StrokeCap.Square
                )
            }
        } else {
            drawCircle(tint, radius = w * 0.4f, center = c)
            drawCircle(NostromaColors.Surface, radius = w * 0.34f, center = Offset(w * 0.65f, h * 0.36f))
        }
    }
}

@Composable
private fun DesktopChatToolbar(
    vm: AppViewModel,
    title: String,
    onOpenSidebar: (() -> Unit)?,
    onToggleWorkbench: (() -> Unit)?,
    onResponseSettings: (() -> Unit)? = null,
    onDelete: (() -> Unit)? = null,
    showMenuState: Boolean = false,
    onMenuChange: ((Boolean) -> Unit)? = null,
    chatOptions: (@Composable () -> Unit)? = null
) {
    val isRemote = vm.mode == AppMode.REMOTE
    val options: List<ModelOption> = if (isRemote) {
        vm.remoteModels
    } else {
        vm.allLocalModels().filter { vm.isLocalInstalled(it.id) }.map { ModelOption(it.id, it.name) }
    }
    val selectedModelId = if (isRemote) vm.selectedRemoteModel else vm.selectedLocalModel
    var internalMenu by remember { mutableStateOf(false) }
    val menuOpen = if (onMenuChange != null) showMenuState else internalMenu
    val setMenu: (Boolean) -> Unit = { onMenuChange?.invoke(it) ?: run { internalMenu = it } }
    Surface(color = NostromaColors.Surface, modifier = Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(44.dp)
                .padding(start = if (onOpenSidebar != null) 4.dp else 20.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (onOpenSidebar != null) {
                IconButton(onClick = onOpenSidebar, modifier = Modifier.size(34.dp)) {
                    Box(Modifier.size(18.dp).border(1.5.dp, NostromaColors.InkMuted, RectangleShape)) {
                        Box(Modifier.fillMaxHeight().width(5.dp).background(NostromaColors.InkMuted))
                    }
                }
                Spacer(Modifier.width(2.dp))
            }
            Text(
                title,
                color = NostromaColors.Ink,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (onToggleWorkbench != null) {
                Box(
                    Modifier
                        .size(30.dp)
                        .background(NostromaColors.Surface, RectangleShape)
                        .border(1.dp, NostromaColors.Line, RectangleShape)
                        .clickable(onClick = onToggleWorkbench),
                    contentAlignment = Alignment.Center
                ) {
                    Canvas(Modifier.size(17.dp)) {
                        val w = size.width
                        val h = size.height
                        for (i in 0..2) {
                            val y = h * (0.26f + i * 0.24f)
                            val path = androidx.compose.ui.graphics.Path().apply {
                                moveTo(w * 0.12f, y)
                                lineTo(w * 0.5f, y - h * 0.14f)
                                lineTo(w * 0.88f, y)
                                lineTo(w * 0.5f, y + h * 0.14f)
                                close()
                            }
                            drawPath(path, NostromaColors.InkMuted, style = androidx.compose.ui.graphics.drawscope.Stroke(width = w * 0.085f))
                        }
                    }
                }
                Spacer(Modifier.width(4.dp))
            }
            IconButton(onClick = { vm.toggleTheme() }, modifier = Modifier.size(36.dp)) {
                ThemeToggleIcon()
            }
            Box {
                IconButton(onClick = { setMenu(true) }, modifier = Modifier.size(36.dp)) {
                    Icon(
                        Icons.Default.MoreVert,
                        stringResource(R.string.chat_options),
                        tint = NostromaColors.InkMuted,
                        modifier = Modifier.size(18.dp)
                    )
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { setMenu(false) }) {
                    Text(
                        stringResource(R.string.model),
                        color = NostromaColors.InkMuted,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                    )
                    if (options.isEmpty()) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.no_model), fontSize = 13.sp) },
                            onClick = { setMenu(false) }
                        )
                    }
                    for (option in options) {
                        val on = option.id == selectedModelId
                        DropdownMenuItem(
                            text = {
                                Text(
                                    (if (on) "› " else "  ") + option.name,
                                    fontSize = 13.sp,
                                    color = if (on) NostromaColors.AmberDark else NostromaColors.Ink,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            },
                            onClick = {
                                if (isRemote) vm.selectRemoteModel(option.id) else vm.selectLocalModel(option.id)
                                setMenu(false)
                            }
                        )
                    }
                    if (!isRemote && vm.localLoaded) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.unload_model), fontSize = 13.sp) },
                            onClick = {
                                setMenu(false)
                                vm.unloadLocalModel()
                            }
                        )
                    }
                    if (onResponseSettings != null || chatOptions != null || onDelete != null) {
                        HorizontalDivider(color = NostromaColors.LineSoft)
                    }
                    if (onResponseSettings != null) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.response_settings), fontSize = 13.sp) },
                            onClick = {
                                setMenu(false)
                                onResponseSettings()
                            }
                        )
                    }
                    chatOptions?.invoke()
                    if (onDelete != null) {
                        DropdownMenuItem(
                            text = { Text(stringResource(R.string.delete_chat), fontSize = 13.sp, color = NostromaColors.Error) },
                            onClick = {
                                setMenu(false)
                                onDelete()
                            }
                        )
                    }
                }
            }
        }
    }
    HorizontalDivider(color = NostromaColors.Line)
}

@Composable
private fun ChatScreen(
    vm: AppViewModel,
    chat: ActiveChat,
    expanded: Boolean,
    onToggleWorkbench: (() -> Unit)?,
    onOpenSidebar: (() -> Unit)?
) {
    var input by rememberSaveable(chat.id) { mutableStateOf("") }
    var inputFocused by remember { mutableStateOf(false) }
    var showMenu by remember { mutableStateOf(false) }
    var showSettings by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    val density = LocalDensity.current
    val composerShape = remember(density) {
        GenericShape { size, _ ->
            val cut = 16.dp.value * density.density
            moveTo(cut, 0f)
            lineTo(size.width, 0f)
            lineTo(size.width, size.height - cut)
            lineTo(size.width - cut, size.height)
            lineTo(0f, size.height)
            lineTo(0f, cut)
            close()
        }
    }
    var addMenuOpen by remember { mutableStateOf(false) }
    var projectDialogOpen by remember { mutableStateOf(false) }
    var appModeMenuOpen by remember { mutableStateOf(false) }
    var modeMenuOpen by remember { mutableStateOf(false) }
    var skillsMenuOpen by remember { mutableStateOf(false) }
    var readingFiles by remember { mutableStateOf(false) }
    var isListening by remember { mutableStateOf(false) }
    var dictationActive by remember { mutableStateOf(false) }
    var dictationBase by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val attachmentAdded = stringResource(R.string.attachment_added)
    val attachmentFailed = stringResource(R.string.attachment_failed)
    val readingLabel = stringResource(R.string.reading_files)
    val modeOptions = if (vm.mode == AppMode.REMOTE) chatModeChoices else chatModeChoices.filter { it.id != "mission" }
    val modeChoice = modeOptions.firstOrNull { it.id == chat.chatMode } ?: modeOptions[0]
    val skillsLabel = stringResource(R.string.tab_skills)
    val enabledSkills = vm.remoteSkills.count { it.enabled }
    val skillsTitle = if (vm.mode == AppMode.REMOTE && vm.remoteSkills.isNotEmpty()) {
        stringResource(R.string.skills_with_count, enabledSkills)
    } else {
        skillsLabel
    }
    val skillsCountText = if (vm.mode == AppMode.REMOTE && vm.remoteSkills.isNotEmpty()) enabledSkills.toString() else ""
    val speechRecognizer = remember(context) {
        if (SpeechRecognizer.isRecognitionAvailable(context)) SpeechRecognizer.createSpeechRecognizer(context) else null
    }
    DisposableEffect(speechRecognizer) {
        onDispose {
            try {
                speechRecognizer?.destroy()
            } catch (_: Exception) {
            }
        }
    }
    LaunchedEffect(chat.id) {
        try {
            speechRecognizer?.cancel()
        } catch (_: Exception) {
        }
        dictationActive = false
        isListening = false
        dictationBase = ""
    }
    LaunchedEffect(skillsMenuOpen, vm.mode) {
        if (skillsMenuOpen && vm.mode == AppMode.REMOTE) {
            vm.clearRemoteError()
            vm.refreshRemoteSkills()
        }
    }
    fun startDictation() {
        val recognizer = speechRecognizer
        if (recognizer == null) {
            Toast.makeText(context, context.getString(R.string.dictation_unavailable), Toast.LENGTH_LONG).show()
            return
        }
        dictationBase = input
        val listener = object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
                if (!dictationActive) return
                isListening = false
                dictationActive = false
                val message = dictationErrorMessage(context, error)
                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    if (dictationBase == input || input.isBlank()) {
                        Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
                    }
                } else {
                    Toast.makeText(context, message, Toast.LENGTH_LONG).show()
                }
            }
            override fun onResults(results: Bundle?) {
                if (!dictationActive) return
                val spoken = speechTranscript(results)
                if (spoken.isNotEmpty()) {
                    input = mergeDictation(dictationBase, spoken)
                }
                isListening = false
                dictationActive = false
            }
            override fun onPartialResults(partialResults: Bundle?) {
                if (!dictationActive) return
                val spoken = speechTranscript(partialResults)
                if (spoken.isNotEmpty()) {
                    input = mergeDictation(dictationBase, spoken)
                }
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        }
        recognizer.setRecognitionListener(listener)
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        }
        dictationActive = true
        isListening = true
        try {
            recognizer.startListening(intent)
        } catch (_: Exception) {
            dictationActive = false
            isListening = false
            Toast.makeText(context, context.getString(R.string.dictation_failed), Toast.LENGTH_LONG).show()
        }
    }
    val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            startDictation()
        } else {
            Toast.makeText(context, context.getString(R.string.dictation_permission_denied), Toast.LENGTH_LONG).show()
        }
    }
    val toggleDictation: () -> Unit = {
        if (isListening) {
            try {
                speechRecognizer?.stopListening()
            } catch (_: Exception) {
            }
            isListening = false
        } else if (!vm.generating && !readingFiles) {
            when {
                speechRecognizer == null ->
                    Toast.makeText(context, context.getString(R.string.dictation_unavailable), Toast.LENGTH_LONG).show()
                ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED ->
                    micPermission.launch(Manifest.permission.RECORD_AUDIO)
                else -> startDictation()
            }
        }
    }
    fun applyAttachment(result: ChatAttachment) {
        if (result.text.isBlank()) {
            Toast.makeText(context, attachmentFailed, Toast.LENGTH_LONG).show()
            return
        }
        val prefix = "Attached ${result.label}\n\n${result.text}"
        input = if (input.isBlank()) prefix else "$input\n\n$prefix"
        Toast.makeText(context, attachmentAdded, Toast.LENGTH_SHORT).show()
        if (result.skipped > 0) {
            Toast.makeText(context, context.getString(R.string.attachment_skipped, result.skipped), Toast.LENGTH_LONG).show()
        }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (!uris.isNullOrEmpty()) {
            readingFiles = true
            scope.launch {
                try {
                    val result = withContext(Dispatchers.IO) { readAttachmentFiles(context, uris) }
                    applyAttachment(result)
                } finally {
                    readingFiles = false
                }
            }
        }
    }
    val folderPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            val ws = vm.addLocalWorkspace(uri, folderName(context, uri))
            if (ws == null) {
                Toast.makeText(context, context.getString(R.string.add_project_failed), Toast.LENGTH_LONG).show()
            } else {
                Toast.makeText(context, context.getString(R.string.workspace_added, ws.name), Toast.LENGTH_SHORT).show()
                vm.setActiveChatWorkspace(ws.path) { err ->
                    if (err != null) Toast.makeText(context, err, Toast.LENGTH_LONG).show()
                }
            }
        }
    }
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
        vm.allLocalModels().filter { vm.isLocalInstalled(it.id) }.map { ModelOption(it.id, it.name) }
    }
    val selectedModelId = if (vm.mode == AppMode.REMOTE) vm.selectedRemoteModel else vm.selectedLocalModel
    val selectedModelLabel = options.firstOrNull { it.id == selectedModelId }?.name
        ?: stringResource(R.string.no_model)
    val messages = chat.messages
    val chatWorkspacePath = chat.session.optString("workspace", "")
    val chatWorkspace = vm.workspaceForPath(chatWorkspacePath)
    val projectLabel = when {
        chatWorkspacePath.isBlank() -> null
        chatWorkspace != null -> chatWorkspace.name
        else -> chatWorkspacePath.substringAfterLast('/').substringAfterLast('\\').ifBlank { chatWorkspacePath }
    }
    val pendingTools = messages.flatMap { it.tools }.filter { it.proposed }
    val lastMessage = messages.lastOrNull()
    val streamingTail = lastMessage != null && lastMessage.streaming &&
        lastMessage.id == vm.streamingMessageId && vm.streamingChatId == chat.id
    LaunchedEffect(messages.size, streamingTail, vm.streamingMessageId) {
        if (messages.isEmpty()) return@LaunchedEffect
        val target = messages.size - 1
        listState.animateScrollToItem(target)
        if (streamingTail) {
            snapshotFlow { vm.streamingText.length }.collect { length ->
                if (length > 0) listState.scrollToItem(target)
            }
        }
    }

    Column(Modifier.fillMaxSize().background(NostromaColors.Paper)) {
        DesktopChatToolbar(
            vm = vm,
            title = chat.title,
            onOpenSidebar = onOpenSidebar,
            onToggleWorkbench = onToggleWorkbench,
            onResponseSettings = { showSettings = true },
            onDelete = { confirmDelete = true },
            showMenuState = showMenu,
            onMenuChange = { showMenu = it }
        )

        if (vm.modelLoading) {
            LinearProgressIndicator(
                Modifier.fillMaxWidth(),
                color = NostromaColors.Amber,
                trackColor = NostromaColors.PaperDark
            )
        }
        vm.info?.let { message ->
            Surface(color = NostromaColors.AmberTint) {
                Text(
                    message,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 7.dp),
                    color = NostromaColors.Ink,
                    fontSize = 12.sp
                )
            }
        }
        vm.error?.let { message ->
            Surface(color = NostromaColors.ErrorTint) {
                Row(
                    Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 2.dp, bottom = 2.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(message, modifier = Modifier.weight(1f), color = NostromaColors.Error, fontSize = 12.sp)
                    IconButton(onClick = { vm.clearMessages() }) {
                        Icon(Icons.Default.Close, null, tint = NostromaColors.Error, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
        if (vm.loadingChat) {
            LinearProgressIndicator(
                Modifier.fillMaxWidth(),
                color = NostromaColors.Amber,
                trackColor = NostromaColors.PaperDark
            )
        }

        Box(Modifier.weight(1f).fillMaxWidth()) {
            WorldBackground()
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val narrow = maxWidth < 600.dp
                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxHeight()
                        .widthIn(max = 920.dp)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(
                        horizontal = if (narrow) 16.dp else 28.dp,
                        vertical = 22.dp
                    ),
                    verticalArrangement = Arrangement.spacedBy(if (vm.compactMode) 16.dp else 22.dp)
                ) {
                    if (messages.isEmpty()) {
                        item {
                            Column(
                                Modifier.fillMaxWidth().padding(top = 72.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                NostromaBrand(markSize = 23.dp)
                                Spacer(Modifier.height(14.dp))
                                Text(
                                    stringResource(R.string.message_hint),
                                    color = NostromaColors.InkMuted,
                                    fontSize = 12.sp
                                )
                            }
                        }
                    } else {
                        itemsIndexed(messages, key = { _, message -> message.id }) { index, message ->
                            val shown = if (message.streaming && message.id == vm.streamingMessageId &&
                                vm.streamingChatId == chat.id
                            ) {
                                message.copy(content = vm.streamingText)
                            } else {
                                message
                            }
                            DesktopMessageRow(
                                message = shown,
                                modelLabel = selectedModelLabel,
                                celebrate = message.role == "assistant" && index == messages.lastIndex && !vm.generating,
                                canRegenerate = message.role == "assistant" && index == messages.lastIndex && !vm.generating,
                                onCopy = { clipboard.setText(AnnotatedString(message.content)) },
                                onShare = { shareText(message.content) },
                                onQuote = {
                                    val quoted = message.content.lines().joinToString("\n") { "> $it" }
                                    input = if (input.isBlank()) "$quoted\n\n" else "$quoted\n\n$input"
                                },
                                onEditResend = { vm.editAndResend(message.id) },
                                onRegenerate = { vm.regenerateLast() },
                                onBranch = { vm.branchChat(message.id) }
                            )
                        }
                    }
                }
            }
        }

        val tokensIn = chat.session.optInt("tokensIn", 0)
        val tokensOut = chat.session.optInt("tokensOut", 0)
        Box(
            Modifier
                .fillMaxWidth()
                .background(NostromaColors.Surface.copy(alpha = 0.9f))
                .drawBehind {
                    drawLine(NostromaColors.Line, Offset(0f, 0f), Offset(size.width, 0f), strokeWidth = 1.dp.toPx())
                }
        ) {
            val narrow = !expanded
            Column(
                Modifier
                    .align(Alignment.Center)
                    .widthIn(max = 920.dp)
                    .fillMaxWidth()
                    .padding(
                        start = if (narrow) 14.dp else 28.dp,
                        end = if (narrow) 14.dp else 28.dp,
                        top = 14.dp,
                        bottom = 12.dp
                    )
            ) {
                if (readingFiles) {
                    Text(
                        readingLabel,
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(start = 4.dp, bottom = 4.dp)
                    )
                }
                if (isListening) {
                    Text(
                        stringResource(R.string.dictation_listening),
                        color = NostromaColors.Amber,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(start = 4.dp, bottom = 4.dp)
                    )
                }
                for (tool in pendingTools) {
                    AgentApprovalCard(
                        tool = tool,
                        onDeny = { vm.answerAgentTool(tool.id, false) },
                        onApprove = { vm.answerAgentTool(tool.id, true) }
                    )
                    Spacer(Modifier.height(8.dp))
                }
                Surface(
                    shape = composerShape,
                    color = NostromaColors.Surface,
                    border = BorderStroke(1.5.dp, if (inputFocused) NostromaColors.Amber else NostromaColors.Line),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.fillMaxWidth().padding(if (narrow) 12.dp else 16.dp)) {
                        if (projectLabel != null) {
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable(enabled = !vm.generating) { projectDialogOpen = true }
                                    .padding(bottom = 6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(
                                    Icons.Default.List,
                                    null,
                                    tint = NostromaColors.AmberDark,
                                    modifier = Modifier.size(13.dp)
                                )
                                Spacer(Modifier.width(5.dp))
                                Text(
                                    projectLabel,
                                    color = NostromaColors.AmberDark,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                        BasicTextField(
                            value = input,
                            onValueChange = { next ->
                                if (isListening || dictationActive) {
                                    try {
                                        speechRecognizer?.cancel()
                                    } catch (_: Exception) {
                                    }
                                    isListening = false
                                    dictationActive = false
                                }
                                input = next
                            },
                            enabled = !vm.modelLoading,
                            textStyle = TextStyle(
                                color = NostromaColors.Ink,
                                fontSize = 14.sp,
                                lineHeight = 21.sp,
                                fontFamily = NostromaMono
                            ),
                            cursorBrush = SolidColor(NostromaColors.Amber),
                            maxLines = 6,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .onFocusChanged { inputFocused = it.isFocused },
                            decorationBox = { inner ->
                                Box {
                                    if (input.isEmpty()) {
                                        Text(
                                            stringResource(R.string.message_hint),
                                            color = NostromaColors.InkMuted,
                                            fontSize = 14.sp,
                                            fontFamily = NostromaMono
                                        )
                                    }
                                    inner()
                                }
                            }
                        )
                        Spacer(Modifier.height(8.dp))
                        BoxWithConstraints(Modifier.fillMaxWidth()) {
                            val wide = maxWidth >= 560.dp
                            val tight = maxWidth < 420.dp
                            val control = if (tight) 30.dp else 34.dp
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Box {
                                Box(
                                    Modifier
                                        .size(control)
                                        .background(NostromaColors.PaperDark, RectangleShape)
                                        .clickable(enabled = !vm.generating && !readingFiles) { addMenuOpen = true },
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(
                                        Icons.Default.Add,
                                        stringResource(R.string.add_or_open),
                                        tint = if (vm.generating || readingFiles) NostromaColors.InkMuted.copy(alpha = 0.5f) else NostromaColors.InkMuted,
                                        modifier = Modifier.size(18.dp)
                                    )
                                }
                                DropdownMenu(
                                    expanded = addMenuOpen,
                                    onDismissRequest = { addMenuOpen = false },
                                    modifier = Modifier.widthIn(min = 250.dp, max = 320.dp)
                                ) {
                                    DropdownMenuItem(
                                        text = {
                                            Column {
                                                Text(stringResource(R.string.add_files), color = NostromaColors.Ink, fontSize = 13.sp)
                                                Text(stringResource(R.string.add_files_hint), color = NostromaColors.InkMuted, fontSize = 10.sp, lineHeight = 14.sp)
                                            }
                                        },
                                        leadingIcon = { Icon(Icons.Default.Add, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(16.dp)) },
                                        enabled = !vm.generating && !readingFiles,
                                        onClick = {
                                            addMenuOpen = false
                                            filePicker.launch(arrayOf("*/*"))
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = {
                                            Column {
                                                Text(stringResource(R.string.add_project), color = NostromaColors.Ink, fontSize = 13.sp)
                                                Text(stringResource(R.string.add_project_hint), color = NostromaColors.InkMuted, fontSize = 10.sp, lineHeight = 14.sp)
                                            }
                                        },
                                        leadingIcon = { Icon(Icons.Default.List, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(16.dp)) },
                                        enabled = !vm.generating && !readingFiles,
                                        onClick = {
                                            addMenuOpen = false
                                            if (vm.mode == AppMode.REMOTE) projectDialogOpen = true else folderPicker.launch(null)
                                        }
                                    )
                                }
                            }
                            Spacer(Modifier.width(if (tight) 4.dp else 8.dp))
                            val remoteMode = vm.mode == AppMode.REMOTE
                            Box {
                                Row(
                                    Modifier
                                        .height(control)
                                        .background(NostromaColors.PaperDark, RectangleShape)
                                        .border(
                                            1.dp,
                                            if (remoteMode) NostromaColors.Line else NostromaColors.Amber.copy(alpha = 0.45f),
                                            RectangleShape
                                        )
                                        .clickable(enabled = !vm.generating && !vm.modelLoading) { appModeMenuOpen = true }
                                        .padding(horizontal = if (tight) 5.dp else 7.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        painterResource(if (remoteMode) R.drawable.ic_mode_computer else R.drawable.ic_mode_phone),
                                        null,
                                        tint = if (remoteMode) NostromaColors.Green else NostromaColors.Amber,
                                        modifier = Modifier.size(if (tight) 12.dp else 14.dp)
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(
                                        stringResource(if (remoteMode) R.string.mode_remote else R.string.mode_local_short),
                                        color = NostromaColors.Ink,
                                        fontSize = if (tight) 10.sp else 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        maxLines = 1
                                    )
                                    if (!tight) {
                                        Spacer(Modifier.width(2.dp))
                                        Icon(
                                            Icons.Default.KeyboardArrowDown,
                                            stringResource(R.string.settings_mode),
                                            tint = NostromaColors.InkMuted,
                                            modifier = Modifier.size(13.dp)
                                        )
                                    }
                                }
                                DropdownMenu(
                                    expanded = appModeMenuOpen,
                                    onDismissRequest = { appModeMenuOpen = false },
                                    modifier = Modifier.widthIn(min = 250.dp, max = 320.dp)
                                ) {
                                    Text(
                                        stringResource(R.string.settings_mode),
                                        color = NostromaColors.InkMuted,
                                        fontSize = 10.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                                    )
                                    DropdownMenuItem(
                                        text = {
                                            Column {
                                                Text(
                                                    stringResource(R.string.mode_remote),
                                                    color = NostromaColors.Ink,
                                                    fontSize = 13.sp,
                                                    fontWeight = if (remoteMode) FontWeight.SemiBold else FontWeight.Normal
                                                )
                                                Text(
                                                    stringResource(R.string.mode_remote_hint),
                                                    color = NostromaColors.InkMuted,
                                                    fontSize = 10.sp,
                                                    lineHeight = 14.sp
                                                )
                                            }
                                        },
                                        leadingIcon = {
                                            Icon(painterResource(R.drawable.ic_mode_computer), null, tint = NostromaColors.Green, modifier = Modifier.size(16.dp))
                                        },
                                        trailingIcon = if (remoteMode) {
                                            { Text("✓", color = NostromaColors.Amber, fontSize = 13.sp) }
                                        } else null,
                                        enabled = !vm.generating && !vm.modelLoading,
                                        onClick = {
                                            appModeMenuOpen = false
                                            vm.switchMode(AppMode.REMOTE)
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = {
                                            Column {
                                                Text(
                                                    stringResource(R.string.mode_local),
                                                    color = NostromaColors.Ink,
                                                    fontSize = 13.sp,
                                                    fontWeight = if (!remoteMode) FontWeight.SemiBold else FontWeight.Normal
                                                )
                                                Text(
                                                    stringResource(R.string.mode_local_hint),
                                                    color = NostromaColors.InkMuted,
                                                    fontSize = 10.sp,
                                                    lineHeight = 14.sp
                                                )
                                            }
                                        },
                                        leadingIcon = {
                                            Icon(painterResource(R.drawable.ic_mode_phone), null, tint = NostromaColors.Amber, modifier = Modifier.size(16.dp))
                                        },
                                        trailingIcon = if (!remoteMode) {
                                            { Text("✓", color = NostromaColors.Amber, fontSize = 13.sp) }
                                        } else null,
                                        enabled = !vm.generating && !vm.modelLoading,
                                        onClick = {
                                            appModeMenuOpen = false
                                            vm.switchMode(AppMode.LOCAL)
                                        }
                                    )
                                }
                            }
                            // The mode chip applies in both modes: on the desktop it controls commands and tools, on the phone the project files.
                            Spacer(Modifier.width(2.dp))
                            Box {
                                Row(
                                    Modifier
                                        .height(control)
                                        .clickable(enabled = !vm.generating) { modeMenuOpen = true }
                                        .padding(horizontal = if (tight) 4.dp else 6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    if (!tight) {
                                        Icon(modeChoice.icon, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(15.dp))
                                        Spacer(Modifier.width(6.dp))
                                    }
                                    Text(stringResource(modeChoice.labelRes), color = NostromaColors.InkSoft, fontSize = if (tight) 11.sp else 12.sp)
                                    if (!tight) {
                                        Spacer(Modifier.width(2.dp))
                                        Icon(Icons.Default.KeyboardArrowDown, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(14.dp))
                                    }
                                }
                                DropdownMenu(
                                    expanded = modeMenuOpen,
                                    onDismissRequest = { modeMenuOpen = false },
                                    modifier = Modifier.widthIn(min = 250.dp, max = 330.dp)
                                ) {
                                    for (option in modeOptions) {
                                        val selected = option.id == modeChoice.id
                                        DropdownMenuItem(
                                            text = {
                                                Column {
                                                    Text(
                                                        stringResource(option.labelRes),
                                                        color = NostromaColors.Ink,
                                                        fontSize = 13.sp,
                                                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal
                                                    )
                                                    Text(stringResource(option.hintRes), color = NostromaColors.InkMuted, fontSize = 10.sp, lineHeight = 14.sp)
                                                }
                                            },
                                            leadingIcon = {
                                                Icon(
                                                    option.icon,
                                                    null,
                                                    tint = if (selected) NostromaColors.Amber else NostromaColors.InkMuted,
                                                    modifier = Modifier.size(16.dp)
                                                )
                                            },
                                            trailingIcon = {
                                                if (selected) Text("✓", color = NostromaColors.Amber, fontSize = 13.sp)
                                            },
                                            enabled = !vm.generating,
                                            onClick = {
                                                modeMenuOpen = false
                                                vm.setChatMode(option.id)
                                            }
                                        )
                                    }
                                }
                            }
                            Spacer(Modifier.width(2.dp))
                            Box {
                                Row(
                                    Modifier
                                        .height(control)
                                        .clickable(enabled = !vm.generating) { skillsMenuOpen = true }
                                        .padding(horizontal = if (tight) 4.dp else 6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        Icons.Default.Star,
                                        if (wide) null else skillsLabel,
                                        tint = if (vm.mode == AppMode.REMOTE) NostromaColors.InkMuted else NostromaColors.InkMuted.copy(alpha = 0.55f),
                                        modifier = Modifier.size(15.dp)
                                    )
                                    if (wide) {
                                        Spacer(Modifier.width(6.dp))
                                        Text(skillsTitle, color = NostromaColors.InkSoft, fontSize = 12.sp, maxLines = 1)
                                    } else if (skillsCountText.isNotEmpty()) {
                                        Spacer(Modifier.width(3.dp))
                                        Text(skillsCountText, color = NostromaColors.InkSoft, fontSize = 11.sp)
                                    }
                                    Spacer(Modifier.width(2.dp))
                                    Icon(Icons.Default.KeyboardArrowDown, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(14.dp))
                                }
                                DropdownMenu(
                                    expanded = skillsMenuOpen,
                                    onDismissRequest = { skillsMenuOpen = false },
                                    modifier = Modifier.widthIn(min = 250.dp, max = 340.dp)
                                ) {
                                    Text(
                                        stringResource(if (vm.mode == AppMode.REMOTE) R.string.skills_composer_hint else R.string.skills_remote_only),
                                        color = NostromaColors.InkMuted,
                                        fontSize = 10.sp,
                                        lineHeight = 14.sp,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                                    )
                                    if (vm.mode == AppMode.REMOTE) {
                                        vm.remoteError?.let { message ->
                                            Text(
                                                message,
                                                color = NostromaColors.Error,
                                                fontSize = 11.sp,
                                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)
                                            )
                                        }
                                        if (vm.remoteLoading && vm.remoteSkills.isEmpty()) {
                                            Text(
                                                stringResource(R.string.loading),
                                                color = NostromaColors.InkMuted,
                                                fontSize = 12.sp,
                                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                                            )
                                        } else if (vm.remoteSkills.isEmpty() && vm.remoteError == null) {
                                            Text(
                                                stringResource(R.string.no_skills),
                                                color = NostromaColors.InkMuted,
                                                fontSize = 12.sp,
                                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
                                            )
                                        }
                                        for (skill in vm.remoteSkills) {
                                            val busy = vm.remoteWorkingId == skill.id
                                            DropdownMenuItem(
                                                text = {
                                                    Column {
                                                        Text(
                                                            skill.name,
                                                            color = NostromaColors.Ink,
                                                            fontSize = 13.sp,
                                                            fontWeight = if (skill.enabled) FontWeight.SemiBold else FontWeight.Normal
                                                        )
                                                        if (skill.description.isNotBlank()) {
                                                            Text(
                                                                skill.description,
                                                                color = NostromaColors.InkMuted,
                                                                fontSize = 10.sp,
                                                                lineHeight = 14.sp,
                                                                maxLines = 2,
                                                                overflow = TextOverflow.Ellipsis
                                                            )
                                                        }
                                                        if (skill.triggers.isNotEmpty()) {
                                                            Text(
                                                                skill.triggers.joinToString(" · "),
                                                                color = NostromaColors.InkMuted.copy(alpha = 0.8f),
                                                                fontSize = 9.sp,
                                                                maxLines = 1,
                                                                overflow = TextOverflow.Ellipsis
                                                            )
                                                        }
                                                    }
                                                },
                                                leadingIcon = {
                                                    Icon(
                                                        if (skill.enabled) Icons.Default.Check else Icons.Default.Star,
                                                        null,
                                                        tint = if (skill.enabled) NostromaColors.Amber else NostromaColors.InkMuted,
                                                        modifier = Modifier.size(16.dp)
                                                    )
                                                },
                                                trailingIcon = if (busy) {
                                                    {
                                                        CircularProgressIndicator(
                                                            modifier = Modifier.size(14.dp),
                                                            color = NostromaColors.Amber,
                                                            strokeWidth = 1.5.dp
                                                        )
                                                    }
                                                } else null,
                                                enabled = vm.remoteWorkingId == null,
                                                onClick = { vm.toggleRemoteSkill(skill) }
                                            )
                                        }
                                    }
                                }
                            }
                            Spacer(Modifier.weight(1f))
                            if (wide) {
                                Text(
                                    selectedModelLabel,
                                    color = NostromaColors.InkMuted,
                                    fontSize = 10.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.widthIn(max = 110.dp)
                                )
                                Spacer(Modifier.width(4.dp))
                            }
                            IconButton(
                                onClick = toggleDictation,
                                enabled = isListening || (!vm.generating && !readingFiles),
                                modifier = Modifier.size(control)
                            ) {
                                Icon(
                                    painterResource(R.drawable.ic_mic),
                                    stringResource(if (isListening) R.string.stop_dictation else R.string.speech_to_text),
                                    tint = when {
                                        isListening -> NostromaColors.Amber
                                        vm.generating || readingFiles -> NostromaColors.InkMuted.copy(alpha = 0.45f)
                                        else -> NostromaColors.InkMuted
                                    },
                                    modifier = Modifier.size(17.dp)
                                )
                            }
                            IconButton(onClick = { showSettings = true }, modifier = Modifier.size(control)) {
                                Icon(
                                    Icons.Default.Settings,
                                    stringResource(R.string.response_settings),
                                    tint = NostromaColors.InkMuted,
                                    modifier = Modifier.size(17.dp)
                                )
                            }
                            Spacer(Modifier.width(if (tight) 0.dp else 2.dp))
                            if (vm.generating) {
                                OutlinedButton(
                                    onClick = { vm.stopGeneration() },
                                    shape = RectangleShape,
                                    border = BorderStroke(1.dp, NostromaColors.Line),
                                    contentPadding = PaddingValues(horizontal = 12.dp),
                                    modifier = Modifier.height(36.dp)
                                ) {
                                    Text(stringResource(R.string.stop), fontSize = 12.sp, color = NostromaColors.Ink)
                                }
                            } else {
                                Button(
                                    onClick = {
                                        if (isListening || dictationActive) {
                                            try {
                                                speechRecognizer?.cancel()
                                            } catch (_: Exception) {
                                            }
                                            isListening = false
                                            dictationActive = false
                                            dictationBase = ""
                                        }
                                        val text = input
                                        if (text.isNotBlank()) {
                                            vm.send(text)
                                            input = ""
                                        }
                                    },
                                    enabled = input.isNotBlank() && !vm.modelLoading && !readingFiles,
                                    shape = RectangleShape,
                                    border = if (NostromaColors.dark) BorderStroke(1.dp, NostromaColors.Line) else null,
                                    contentPadding = PaddingValues(0.dp),
                                    modifier = Modifier.size(36.dp),
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = if (NostromaColors.dark) NostromaColors.PaperDark else NostromaColors.Amber,
                                        contentColor = if (NostromaColors.dark) NostromaColors.Ink else NostromaColors.OnAmber,
                                        disabledContainerColor = if (NostromaColors.dark) NostromaColors.PaperDark else NostromaColors.Amber.copy(alpha = 0.45f),
                                        disabledContentColor = if (NostromaColors.dark) NostromaColors.InkMuted else NostromaColors.OnAmber
                                    )
                                ) {
                                    Icon(Icons.Default.Send, null, modifier = Modifier.size(16.dp))
                                }
                            }
                            }
                        }
                    }
                }
                if (tokensIn > 0 || tokensOut > 0) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Tokens: $tokensIn in · $tokensOut out",
                        color = NostromaColors.InkMuted,
                        fontSize = 10.sp,
                        modifier = Modifier.padding(start = 4.dp)
                    )
                }
            }
        }
    }

    if (projectDialogOpen) {
        val currentWorkspace = chat.session.optString("workspace", "")
        val noProjectSelected = currentWorkspace.isEmpty() && vm.workspaceForPath("") == null
        AlertDialog(
            shape = RectangleShape,
            onDismissRequest = { projectDialogOpen = false },
            title = { Text(stringResource(R.string.choose_project)) },
            text = {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp)
                        .verticalScroll(rememberScrollState())
                ) {
                    ProjectChoiceRow(
                        label = stringResource(R.string.no_project),
                        selected = noProjectSelected,
                        onClick = {
                            projectDialogOpen = false
                            vm.setActiveChatWorkspace("") { err ->
                                if (err != null) Toast.makeText(context, err, Toast.LENGTH_LONG).show()
                            }
                        }
                    )
                    for (ws in vm.workspaces.filter { !it.archived }) {
                        ProjectChoiceRow(
                            label = ws.name,
                            subtitle = ws.path,
                            selected = ws.matches(currentWorkspace),
                            onClick = {
                                projectDialogOpen = false
                                vm.selectWorkspace(ws.id)
                                vm.setActiveChatWorkspace(ws.path) { err ->
                                    if (err != null) Toast.makeText(context, err, Toast.LENGTH_LONG).show()
                                }
                            }
                        )
                    }
                    if (vm.mode == AppMode.LOCAL) {
                        Spacer(Modifier.height(6.dp))
                        HorizontalDivider(color = NostromaColors.LineSoft)
                        TextButton(onClick = {
                            projectDialogOpen = false
                            folderPicker.launch(null)
                        }) { Text(stringResource(R.string.add_project)) }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { projectDialogOpen = false }) { Text(stringResource(R.string.close)) }
            }
        )
    }

    if (confirmDelete) {
        AlertDialog(
            shape = RectangleShape,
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
private fun ProjectChoiceRow(
    label: String,
    subtitle: String? = null,
    selected: Boolean,
    onClick: () -> Unit
) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                label,
                color = if (selected) NostromaColors.Ink else NostromaColors.InkSoft,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            if (!subtitle.isNullOrBlank()) {
                Text(
                    subtitle,
                    color = NostromaColors.InkMuted,
                    fontSize = 10.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        if (selected) {
            Icon(
                Icons.Default.Check,
                null,
                tint = NostromaColors.Amber,
                modifier = Modifier.size(16.dp)
            )
        }
    }
}

@Composable
private fun DesktopMessageRow(
    message: UiMessage,
    modelLabel: String,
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
    if (isUser) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.End
        ) {
            Surface(
                shape = RectangleShape,
                color = NostromaColors.Surface,
                border = BorderStroke(1.dp, NostromaColors.DialogLine),
                modifier = Modifier.widthIn(max = 560.dp)
            ) {
                Row(
                    Modifier
                        .height(IntrinsicSize.Min)
                        .drawBehind {
                            drawRect(NostromaColors.Amber, Offset(0f, 0f), Size(2.dp.toPx(), size.height))
                        }
                ) {
                    SelectionContainer {
                        MarkdownText(
                            source = message.content,
                            fontSize = 12.sp,
                            lineHeight = 19.sp,
                            baseColor = NostromaColors.Ink,
                            modifier = Modifier.weight(1f).padding(start = 18.dp, end = 6.dp, top = 12.dp, bottom = 12.dp)
                        )
                    }
                    Box {
                        IconButton(onClick = { menu = true }, modifier = Modifier.size(28.dp)) {
                            Icon(Icons.Default.MoreVert, stringResource(R.string.chat_actions), tint = NostromaColors.InkMuted, modifier = Modifier.size(15.dp))
                        }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(text = { Text(stringResource(R.string.copy)) }, onClick = {
                                menu = false
                                onCopy()
                            })
                            DropdownMenuItem(text = { Text(stringResource(R.string.quote)) }, onClick = {
                                menu = false
                                onQuote()
                            })
                            DropdownMenuItem(text = { Text(stringResource(R.string.edit_resend)) }, onClick = {
                                menu = false
                                onEditResend()
                            })
                            DropdownMenuItem(text = { Text(stringResource(R.string.branch)) }, onClick = {
                                menu = false
                                onBranch()
                            })
                        }
                    }
                }
            }
        }
        return
    }

    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(5.dp).background(NostromaColors.Amber))
            Spacer(Modifier.width(8.dp))
            Text(
                modelLabel,
                color = NostromaColors.InkMuted,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                letterSpacing = 0.4.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false)
            )
            Spacer(Modifier.width(10.dp))
            Box(Modifier.weight(1f).height(1.dp).background(NostromaColors.Line))
            if (!message.streaming) {
                Box {
                    IconButton(onClick = { menu = true }, modifier = Modifier.size(26.dp)) {
                        Icon(Icons.Default.MoreVert, stringResource(R.string.chat_actions), tint = NostromaColors.InkMuted, modifier = Modifier.size(14.dp))
                    }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        DropdownMenuItem(text = { Text(stringResource(R.string.copy)) }, onClick = {
                            menu = false
                            onCopy()
                        })
                        DropdownMenuItem(text = { Text(stringResource(R.string.share)) }, onClick = {
                            menu = false
                            onShare()
                        })
                        DropdownMenuItem(text = { Text(stringResource(R.string.quote)) }, onClick = {
                            menu = false
                            onQuote()
                        })
                        if (canRegenerate) {
                            DropdownMenuItem(text = { Text(stringResource(R.string.ask_again)) }, onClick = {
                                menu = false
                                onRegenerate()
                            })
                        }
                        DropdownMenuItem(text = { Text(stringResource(R.string.branch)) }, onClick = {
                            menu = false
                            onBranch()
                        })
                    }
                }
            }
        }
        if (message.tools.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Column(
                modifier = Modifier.fillMaxWidth().widthIn(max = 620.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                for (tool in message.tools) AgentToolRow(tool)
            }
        }
        Spacer(Modifier.height(8.dp))
        if (message.streaming) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                NonoFace(size = 26.dp, mood = NonoMood.THINKING)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.thinking), color = NostromaColors.InkMuted, fontSize = 12.sp)
            }
        }
        if (message.content.isNotEmpty() || !message.streaming) {
            if (message.streaming) Spacer(Modifier.height(8.dp))
            SelectionContainer {
                MarkdownText(
                    source = message.content,
                    fontSize = 12.sp,
                    lineHeight = 19.sp,
                    baseColor = NostromaColors.Ink,
                    modifier = Modifier.fillMaxWidth().widthIn(max = 620.dp)
                )
            }
        }
    }
}

@Composable
private fun AgentToolRow(tool: UiTool) {
    val title = tool.verb.ifEmpty { tool.name }
    val detail = when (tool.state) {
        "proposed" -> stringResource(R.string.waiting_for_your_answer)
        "denied" -> stringResource(R.string.tool_denied)
        "error" -> stringResource(R.string.tool_failed)
        else -> tool.result.ifBlank { tool.effect.ifBlank { tool.preview } }
    }
    Surface(
        shape = RectangleShape,
        color = NostromaColors.Surface,
        border = BorderStroke(1.dp, NostromaColors.Line),
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                title,
                color = NostromaColors.Ink,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium
            )
            if (tool.target.isNotBlank()) {
                Spacer(Modifier.width(8.dp))
                Text(
                    tool.target,
                    color = NostromaColors.InkMuted,
                    fontSize = 10.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false)
                )
            }
        }
    }
    if (detail.isNotBlank()) {
        Text(
            detail,
            color = NostromaColors.InkMuted,
            fontSize = 10.sp,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(start = 4.dp, top = 2.dp)
        )
    }
}

@Composable
private fun AgentApprovalCard(tool: UiTool, onDeny: () -> Unit, onApprove: () -> Unit) {
    val title = tool.verb.ifEmpty { tool.name }
    Surface(
        shape = RectangleShape,
        color = NostromaColors.AmberTint,
        border = BorderStroke(1.dp, NostromaColors.Amber),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
            Text(
                stringResource(R.string.needs_your_approval),
                color = NostromaColors.AmberDark,
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.height(3.dp))
            Text(title, color = NostromaColors.Ink, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            val target = tool.target.ifBlank { tool.preview }
            if (target.isNotBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(
                    target,
                    color = NostromaColors.Ink,
                    fontSize = 11.sp,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (tool.effect.isNotBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(
                    tool.effect,
                    color = NostromaColors.InkMuted,
                    fontSize = 10.sp,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(Modifier.height(8.dp))
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedButton(onClick = onDeny) {
                    Text(stringResource(R.string.deny), fontSize = 11.sp)
                }
                Spacer(Modifier.width(8.dp))
                Button(
                    onClick = onApprove,
                    colors = ButtonDefaults.buttonColors(containerColor = NostromaColors.Amber, contentColor = NostromaColors.Ink)
                ) {
                    Text(stringResource(R.string.approve), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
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
                    valueRange = 0f..1f,
                    steps = 19
                )
                Spacer(Modifier.height(6.dp))
                OutlinedTextField(
                    value = maxTokensText,
                    onValueChange = { value ->
                        val digits = value.filter { it.isDigit() }.take(7)
                        val parsed = digits.toIntOrNull()
                        maxTokensText = if (maxTokensLimit != null && parsed != null && parsed > maxTokensLimit) {
                            maxTokensLimit.toString()
                        } else {
                            digits
                        }
                    },
                    label = { Text(stringResource(R.string.max_tokens)) },
                    supportingText = { Text(stringResource(R.string.max_tokens_default_note)) },
                    singleLine = true,
                    shape = RectangleShape,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val tokens = maxTokensText.toIntOrNull() ?: return@TextButton
                    val effective = if (maxTokensLimit != null) tokens.coerceIn(0, maxTokensLimit) else tokens.coerceIn(0, 1048576)
                    onSave(temperature, topP, effective)
                },
                enabled = maxTokensText.toIntOrNull()?.let { tokens ->
                    val upper = maxTokensLimit ?: 1048576
                    tokens in 0..upper
                } == true
            ) { Text(stringResource(R.string.save)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
        }
    )
}
