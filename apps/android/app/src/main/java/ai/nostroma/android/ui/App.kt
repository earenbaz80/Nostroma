package ai.nostroma.android.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.nostroma.android.AppMode
import ai.nostroma.android.AppViewModel
import ai.nostroma.android.R
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

@Composable
fun NostromaApp(vm: AppViewModel) {
    NostromaTheme(dark = vm.darkTheme) {
        BoxWithConstraints(
            Modifier
                .fillMaxSize()
                .background(NostromaColors.Paper)
                .systemBarsPadding()
                .imePadding()
        ) {
            val expanded = maxWidth >= 700.dp
            var tab by rememberSaveable { mutableStateOf(0) }
            var showPair by rememberSaveable { mutableStateOf(false) }
            val needPair = vm.mode == AppMode.REMOTE && !vm.paired
            val isRemote = vm.mode == AppMode.REMOTE

            LaunchedEffect(vm.mode) {
                if (!isRemote && (tab in 2..6 || tab == 8)) tab = 0
            }

            if (isRemote && (needPair || showPair)) {
                PairScreen(
                    vm = vm,
                    canClose = vm.paired,
                    onClose = { showPair = false },
                    onPaired = { showPair = false }
                )
            } else if (expanded) {
                Row(Modifier.fillMaxSize()) {
                    NavigationRail(
                        containerColor = NostromaColors.PaperDark,
                        modifier = Modifier.fillMaxHeight()
                    ) {
                        Spacer(Modifier.height(8.dp))
                        NavigationRailItem(
                            selected = tab == 0,
                            onClick = { tab = 0 },
                            icon = { Icon(Icons.Default.Home, null) },
                            label = { Text(stringResource(R.string.tab_chats)) }
                        )
                        NavigationRailItem(
                            selected = tab == 1,
                            onClick = { tab = 1 },
                            icon = { Icon(Icons.Default.Face, null) },
                            label = { Text(stringResource(R.string.tab_models)) }
                        )
                        if (isRemote) {
                            NavigationRailItem(
                                selected = tab == 2,
                                onClick = { tab = 2 },
                                icon = { Icon(Icons.Default.Build, null) },
                                label = { Text(stringResource(R.string.tab_engine)) }
                            )
                            NavigationRailItem(
                                selected = tab == 3,
                                onClick = { tab = 3 },
                                icon = { Icon(Icons.Default.Star, null) },
                                label = { Text(stringResource(R.string.tab_skills)) }
                            )
                            NavigationRailItem(
                                selected = tab == 4,
                                onClick = { tab = 4 },
                                icon = { Icon(Icons.Default.DateRange, null) },
                                label = { Text(stringResource(R.string.tab_tasks)) }
                            )
                            NavigationRailItem(
                                selected = tab == 5,
                                onClick = { tab = 5 },
                                icon = { Icon(Icons.Default.List, null) },
                                label = { Text(stringResource(R.string.tab_workspaces)) }
                            )
                            NavigationRailItem(
                                selected = tab == 6,
                                onClick = { tab = 6 },
                                icon = { Icon(Icons.Default.Info, null) },
                                label = { Text(stringResource(R.string.tab_monitor)) }
                            )
                        }
                        NavigationRailItem(
                            selected = tab == 7,
                            onClick = { tab = 7 },
                            icon = { Icon(Icons.Default.Settings, null) },
                            label = { Text(stringResource(R.string.tab_settings)) }
                        )
                    }
                    Box(Modifier.weight(1f).fillMaxSize()) {
                        when (tab) {
                            0 -> Row(Modifier.fillMaxSize()) {
                                ChatListPane(
                                    vm = vm,
                                    modifier = Modifier.width(340.dp).fillMaxSize(),
                                    onOpenChat = { vm.openChat(it) },
                                    onNewChat = { vm.newChat() },
                                    selectedId = vm.activeChat?.id,
                                    showModeSwitch = true
                                )
                                androidx.compose.material3.VerticalDivider(color = NostromaColors.Line)
                                Box(Modifier.weight(1f).fillMaxSize()) {
                                    ChatArea(vm = vm, expanded = true)
                                }
                            }
                            1 -> ModelsScreen(vm = vm, modifier = Modifier.fillMaxSize())
                            2, 3, 4, 5, 6 -> if (isRemote) {
                                RemoteTabContent(tab, vm, onBack = null)
                            } else {
                                ModelsScreen(vm = vm, modifier = Modifier.fillMaxSize())
                            }
                            8 -> RemoteHubScreen(vm = vm, onOpen = { tab = it })
                            else -> SettingsScreen(
                                vm = vm,
                                modifier = Modifier.fillMaxSize(),
                                onOpenPair = {
                                    if (vm.paired) showPair = true else vm.switchMode(AppMode.REMOTE)
                                },
                                onOpenModels = { tab = 1 }
                            )
                        }
                    }
                }
            } else {
                Scaffold(
                    containerColor = NostromaColors.Paper,
                    contentWindowInsets = WindowInsets(0, 0, 0, 0),
                    bottomBar = {
                        if (vm.activeChat == null || tab != 0) {
                            NavigationBar(containerColor = NostromaColors.PaperDark) {
                                NavigationBarItem(
                                    selected = tab == 0,
                                    onClick = { tab = 0 },
                                    icon = { Icon(Icons.Default.Home, null) },
                                    label = { Text(stringResource(R.string.tab_chats)) }
                                )
                                NavigationBarItem(
                                    selected = tab == 1,
                                    onClick = { tab = 1 },
                                    icon = { Icon(Icons.Default.Face, null) },
                                    label = { Text(stringResource(R.string.tab_models)) }
                                )
                                if (isRemote) {
                                    NavigationBarItem(
                                        selected = tab in 2..6 || tab == 8,
                                        onClick = { tab = 8 },
                                        icon = { Icon(Icons.Default.List, null) },
                                        label = { Text(stringResource(R.string.tab_remote)) }
                                    )
                                }
                                NavigationBarItem(
                                    selected = tab == 7,
                                    onClick = { tab = 7 },
                                    icon = { Icon(Icons.Default.Settings, null) },
                                    label = { Text(stringResource(R.string.tab_settings)) }
                                )
                            }
                        }
                    }
                ) { padding ->
                    Box(Modifier.padding(padding).fillMaxSize()) {
                        when (tab) {
                            0 -> {
                                if (vm.activeChat != null) {
                                    ChatArea(vm = vm, expanded = false, onBack = { vm.closeChat() })
                                } else {
                                    ChatListPane(
                                        vm = vm,
                                        modifier = Modifier.fillMaxSize(),
                                        onOpenChat = { vm.openChat(it) },
                                        onNewChat = { vm.newChat() },
                                        selectedId = null,
                                        showModeSwitch = true
                                    )
                                }
                            }
                            1 -> ModelsScreen(vm = vm, modifier = Modifier.fillMaxSize())
                            2, 3, 4, 5, 6 -> if (isRemote) {
                                RemoteTabContent(tab, vm, onBack = { tab = 8 })
                            } else {
                                ModelsScreen(vm = vm, modifier = Modifier.fillMaxSize())
                            }
                            8 -> RemoteHubScreen(vm = vm, onOpen = { tab = it })
                            else -> SettingsScreen(
                                vm = vm,
                                modifier = Modifier.fillMaxSize(),
                                onOpenPair = {
                                    if (vm.paired) showPair = true else vm.switchMode(AppMode.REMOTE)
                                },
                                onOpenModels = { tab = 1 }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RemoteTabContent(tab: Int, vm: AppViewModel, onBack: (() -> Unit)?) {
    when (tab) {
        2 -> RemoteEngineScreen(vm, onBack)
        3 -> RemoteSkillsScreen(vm, onBack)
        4 -> RemoteTasksScreen(vm, onBack)
        5 -> RemoteWorkspacesScreen(vm, onBack)
        6 -> RemoteMonitorScreen(vm, onBack)
    }
}

@Composable
private fun PairScreen(
    vm: AppViewModel,
    canClose: Boolean,
    onClose: () -> Unit,
    onPaired: () -> Unit
) {
    var address by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var pairError by remember { mutableStateOf<String?>(null) }
    var working by remember { mutableStateOf(false) }
    val keyboard = LocalSoftwareKeyboardController.current

    val doPair: (String, String) -> Unit = { url, pin ->
        if (!working) {
            val cleanUrl = url.trim()
            val cleanCode = pin.trim()
            if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
                pairError = vm.getStringPlain(R.string.address_error)
            } else if (!Regex("\\d{6}").matches(cleanCode)) {
                pairError = vm.getStringPlain(R.string.code_error)
            } else {
                keyboard?.hide()
                pairError = null
                working = true
                vm.pair(cleanUrl, cleanCode) { message ->
                    working = false
                    if (message == null) onPaired() else pairError = message
                }
            }
        }
    }

    val scanLauncher = rememberLauncherForActivityResult(ScanContract()) { result ->
        val contents = result.contents
        if (contents != null) {
            val uri = Uri.parse(contents.trim())
            if (!"nostroma".equals(uri.scheme, true) || !"pair".equals(uri.host, true)) {
                pairError = vm.getStringPlain(R.string.scan_invalid)
            } else {
                val url = uri.getQueryParameter("url")
                val pin = uri.getQueryParameter("code")
                if (url.isNullOrBlank() || pin.isNullOrBlank()) {
                    pairError = vm.getStringPlain(R.string.scan_incomplete)
                } else {
                    address = url
                    code = pin
                    doPair(url, pin)
                }
            }
        }
    }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier
                .widthIn(max = 520.dp)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(24.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                NonoFace(44.dp, mood = if (working) NonoMood.THINKING else NonoMood.IDLE)
                Spacer(Modifier.width(10.dp))
                Text(
                    stringResource(R.string.app_name),
                    fontSize = 26.sp,
                    fontWeight = FontWeight.Bold,
                    color = NostromaColors.Ink,
                    modifier = Modifier.weight(1f)
                )
                if (canClose) {
                    IconButton(onClick = onClose) {
                        Icon(Icons.Default.Close, stringResource(R.string.close))
                    }
                }
            }
            Spacer(Modifier.height(22.dp))
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = NostromaColors.Surface,
                border = BorderStroke(1.dp, NostromaColors.Line),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(18.dp)) {
                    Text(
                        stringResource(R.string.pair_title),
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = NostromaColors.Ink
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        stringResource(R.string.pair_lead),
                        color = NostromaColors.InkMuted,
                        fontSize = 15.sp,
                        lineHeight = 21.sp
                    )
                    Spacer(Modifier.height(18.dp))
                    Button(
                        onClick = {
                            val options = ScanOptions().apply {
                                setPrompt(vm.getStringPlain(R.string.scan_prompt))
                                setBeepEnabled(false)
                                setOrientationLocked(false)
                                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                            }
                            scanLauncher.launch(options)
                        },
                        enabled = !working,
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = NostromaColors.Amber,
                            contentColor = NostromaColors.Ink
                        )
                    ) {
                        Text(stringResource(R.string.scan_qr), fontWeight = FontWeight.SemiBold)
                    }
                    Spacer(Modifier.height(18.dp))
                    Text(
                        stringResource(R.string.or_manual),
                        modifier = Modifier.fillMaxWidth(),
                        textAlign = TextAlign.Center,
                        color = NostromaColors.InkMuted,
                        fontSize = 13.sp
                    )
                    Spacer(Modifier.height(14.dp))
                    OutlinedTextField(
                        value = address,
                        onValueChange = { address = it },
                        label = { Text(stringResource(R.string.desktop_address)) },
                        placeholder = { Text("http://192.168.1.20:8793") },
                        singleLine = true,
                        enabled = !working,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = code,
                        onValueChange = { value ->
                            code = value.filter { it.isDigit() }.take(6)
                        },
                        label = { Text(stringResource(R.string.pairing_code)) },
                        placeholder = { Text("482913") },
                        singleLine = true,
                        enabled = !working,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(14.dp))
                    Button(
                        onClick = { doPair(address, code) },
                        enabled = !working,
                        modifier = Modifier.fillMaxWidth().height(46.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = NostromaColors.Ink,
                            contentColor = NostromaColors.Surface
                        )
                    ) {
                        if (working) {
                            CircularProgressIndicator(
                                color = NostromaColors.Amber,
                                strokeWidth = 2.dp,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(stringResource(R.string.pairing))
                        } else {
                            Text(stringResource(R.string.pair))
                        }
                    }
                    pairError?.let { message ->
                        Spacer(Modifier.height(10.dp))
                        Text(message, color = NostromaColors.Error, fontSize = 14.sp)
                    }
                    Spacer(Modifier.height(10.dp))
                    OutlinedButton(
                        onClick = {
                            vm.switchMode(AppMode.LOCAL)
                            onClose()
                        },
                        enabled = !working,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(stringResource(R.string.use_local_instead))
                    }
                }
            }
        }
    }
}

private fun AppViewModel.getStringPlain(id: Int): String {
    return getApplication<android.app.Application>().getString(id)
}
