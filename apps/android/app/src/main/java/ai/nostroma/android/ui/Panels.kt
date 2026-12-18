package ai.nostroma.android.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.core.content.ContextCompat
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.nostroma.android.AppMode
import ai.nostroma.android.AppViewModel
import ai.nostroma.android.BuildConfig
import ai.nostroma.android.R
import ai.nostroma.android.data.ChatSummary
import ai.nostroma.android.data.LocalModel
import ai.nostroma.android.data.formatBytes

@Composable
fun ModeSwitch(vm: AppViewModel, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ModeChip(
            label = stringResource(R.string.mode_remote),
            selected = vm.mode == AppMode.REMOTE,
            onClick = { vm.switchMode(AppMode.REMOTE) },
            modifier = Modifier.weight(1f)
        )
        ModeChip(
            label = stringResource(R.string.mode_local),
            selected = vm.mode == AppMode.LOCAL,
            onClick = { vm.switchMode(AppMode.LOCAL) },
            modifier = Modifier.weight(1f)
        )
    }
}

@Composable
private fun ModeChip(label: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    if (selected) {
        Button(
            onClick = onClick,
            modifier = modifier.height(40.dp),
            contentPadding = PaddingValues(horizontal = 8.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = NostromaColors.Amber,
                contentColor = NostromaColors.Ink
            )
        ) {
            Text(label, maxLines = 1, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
    } else {
        OutlinedButton(
            onClick = onClick,
            modifier = modifier.height(40.dp),
            contentPadding = PaddingValues(horizontal = 8.dp),
            border = BorderStroke(1.dp, NostromaColors.Line)
        ) {
            Text(label, maxLines = 1, fontSize = 13.sp, color = NostromaColors.Ink)
        }
    }
}

@Composable
fun ChatListPane(
    vm: AppViewModel,
    modifier: Modifier = Modifier,
    onOpenChat: (ChatSummary) -> Unit,
    onNewChat: () -> Unit,
    selectedId: String?,
    showModeSwitch: Boolean
) {
    var query by rememberSaveable { mutableStateOf("") }
    var showArchived by rememberSaveable { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<ChatSummary?>(null) }
    var deleteTarget by remember { mutableStateOf<ChatSummary?>(null) }
    val visible = vm.chats.filter { chat ->
        (showArchived || !chat.archived) &&
            (query.isBlank() || chat.title.contains(query.trim(), ignoreCase = true))
    }.sortedWith(
        compareByDescending<ChatSummary> { it.pinned }
            .thenByDescending { if (it.updatedAt.isBlank()) it.createdAt else it.updatedAt }
    )
    Column(modifier.padding(horizontal = 12.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            NonoFace(
                size = 30.dp,
                mood = if (vm.loadingChats || vm.generating) NonoMood.THINKING else NonoMood.IDLE
            )
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    stringResource(R.string.tab_chats),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = NostromaColors.Ink
                )
                Text(
                    if (vm.mode == AppMode.REMOTE) vm.desktopName else stringResource(R.string.mode_local),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp
                )
            }
            IconButton(onClick = { vm.refreshChats() }, enabled = !vm.loadingChats) {
                Icon(Icons.Default.Refresh, stringResource(R.string.refresh))
            }
        }
        if (showModeSwitch) {
            ModeSwitch(vm)
        }
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            placeholder = { Text(stringResource(R.string.search_chats), fontSize = 13.sp) },
            leadingIcon = {
                Icon(Icons.Default.Search, null, modifier = Modifier.size(18.dp), tint = NostromaColors.InkMuted)
            },
            shape = RoundedCornerShape(12.dp)
        )
        if (vm.mode == AppMode.LOCAL) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = { showArchived = !showArchived }) {
                    Text(
                        stringResource(if (showArchived) R.string.hide_archived else R.string.show_archived),
                        fontSize = 12.sp
                    )
                }
                Spacer(Modifier.weight(1f))
                if (query.isNotBlank() || showArchived) {
                    TextButton(onClick = {
                        query = ""
                        showArchived = false
                    }) {
                        Text(stringResource(R.string.cancel), fontSize = 12.sp)
                    }
                }
            }
        } else {
            Spacer(Modifier.height(8.dp))
        }
        if (vm.loadingChats) {
            LinearProgressIndicator(Modifier.fillMaxWidth(), color = NostromaColors.Amber)
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (visible.isEmpty() && !vm.loadingChats) {
                Text(
                    if (query.isNotBlank()) stringResource(R.string.no_results)
                    else stringResource(if (vm.mode == AppMode.REMOTE) R.string.no_chats_remote else R.string.no_chats_local),
                    color = NostromaColors.InkMuted,
                    fontSize = 15.sp,
                    modifier = Modifier.align(Alignment.Center).padding(24.dp)
                )
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    contentPadding = PaddingValues(vertical = 6.dp)
                ) {
                    items(visible, key = { it.id }) { chat ->
                        ChatRow(
                            chat = chat,
                            selected = chat.id == selectedId,
                            showLocalActions = vm.mode == AppMode.LOCAL,
                            onClick = { onOpenChat(chat) },
                            onRename = { renameTarget = chat },
                            onTogglePin = { vm.togglePin(chat) },
                            onToggleArchive = { vm.toggleArchive(chat) },
                            onDelete = { deleteTarget = chat }
                        )
                    }
                }
            }
        }
        Button(
            onClick = onNewChat,
            modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp).height(46.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = NostromaColors.Amber,
                contentColor = NostromaColors.Ink
            )
        ) {
            Icon(Icons.Default.Add, null, modifier = Modifier.height(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.new_chat), fontWeight = FontWeight.SemiBold)
        }
    }

    renameTarget?.let { target ->
        var text by remember(target.id) { mutableStateOf(target.title) }
        AlertDialog(
            onDismissRequest = { renameTarget = null },
            title = { Text(stringResource(R.string.rename_chat_title)) },
            text = {
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.renameChat(target, text)
                        renameTarget = null
                    },
                    enabled = text.isNotBlank()
                ) { Text(stringResource(R.string.save)) }
            },
            dismissButton = {
                TextButton(onClick = { renameTarget = null }) { Text(stringResource(R.string.cancel)) }
            }
        )
    }

    deleteTarget?.let { target ->
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text(stringResource(R.string.delete_chat_title)) },
            text = { Text(stringResource(R.string.delete_chat_body)) },
            confirmButton = {
                TextButton(onClick = {
                    vm.deleteChatById(target)
                    deleteTarget = null
                }) { Text(stringResource(R.string.delete), color = NostromaColors.Error) }
            },
            dismissButton = {
                TextButton(onClick = { deleteTarget = null }) { Text(stringResource(R.string.cancel)) }
            }
        )
    }
}

@Composable
private fun ChatRow(
    chat: ChatSummary,
    selected: Boolean,
    showLocalActions: Boolean,
    onClick: () -> Unit,
    onRename: () -> Unit,
    onTogglePin: () -> Unit,
    onToggleArchive: () -> Unit,
    onDelete: () -> Unit
) {
    var menu by remember { mutableStateOf(false) }
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (selected) NostromaColors.Amber.copy(alpha = 0.28f) else NostromaColors.Surface,
        border = BorderStroke(1.dp, if (selected) NostromaColors.AmberDark else NostromaColors.Line),
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick)
    ) {
        Row(
            Modifier.padding(start = 12.dp, end = 2.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f).padding(vertical = 2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (chat.pinned) {
                        Box(
                            Modifier
                                .size(7.dp)
                                .background(NostromaColors.Amber, CircleShape)
                        )
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(
                        chat.title,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        fontWeight = FontWeight.Medium,
                        color = if (chat.archived) NostromaColors.InkMuted else NostromaColors.Ink,
                        fontSize = 15.sp
                    )
                }
                val stamp = (if (chat.updatedAt.isBlank()) chat.createdAt else chat.updatedAt)
                    .replace("T", " ")
                    .take(16)
                if (stamp.isNotBlank()) {
                    Spacer(Modifier.height(3.dp))
                    Text(
                        if (chat.archived) "${stamp} · ${stringResource(R.string.archive)}" else stamp,
                        color = NostromaColors.InkMuted,
                        fontSize = 12.sp
                    )
                }
            }
            Box {
                IconButton(onClick = { menu = true }, modifier = Modifier.size(36.dp)) {
                    Icon(
                        Icons.Default.MoreVert,
                        stringResource(R.string.chat_actions),
                        tint = NostromaColors.InkMuted,
                        modifier = Modifier.size(18.dp)
                    )
                }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.rename)) },
                        onClick = {
                            menu = false
                            onRename()
                        }
                    )
                    if (showLocalActions) {
                        DropdownMenuItem(
                            text = { Text(stringResource(if (chat.pinned) R.string.unpin else R.string.pin)) },
                            onClick = {
                                menu = false
                                onTogglePin()
                            }
                        )
                        DropdownMenuItem(
                            text = { Text(stringResource(if (chat.archived) R.string.unarchive else R.string.archive)) },
                            onClick = {
                                menu = false
                                onToggleArchive()
                            }
                        )
                    }
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.delete_chat), color = NostromaColors.Error) },
                        onClick = {
                            menu = false
                            onDelete()
                        }
                    )
                }
            }
        }
    }
}

@Composable
fun ModelsScreen(vm: AppViewModel, modifier: Modifier = Modifier) {
    if (vm.mode == AppMode.REMOTE) {
        RemoteModelsScreen(vm, modifier.fillMaxSize())
        return
    }
    val revision = vm.localRevision
    val context = LocalContext.current
    var pendingDownload by remember { mutableStateOf<String?>(null) }
    val notificationPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        pendingDownload?.let { vm.downloadModel(it) }
        pendingDownload = null
    }
    val requestDownload: (String) -> Unit = { id ->
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            pendingDownload = id
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            vm.downloadModel(id)
        }
    }
    val importLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) vm.importLocalModel(uri)
    }
    Column(
        modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        Text(
            stringResource(R.string.tab_models),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(10.dp))

        Text(
            stringResource(R.string.models_local),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(4.dp))
        Text(
            stringResource(R.string.models_local_lead),
            color = NostromaColors.InkMuted,
            fontSize = 13.sp,
            lineHeight = 18.sp
        )
        Spacer(Modifier.height(10.dp))

        OutlinedButton(
            onClick = { importLauncher.launch(arrayOf("*/*")) },
            enabled = !vm.importing
        ) {
            Text(stringResource(R.string.import_gguf))
        }
        if (vm.importing) {
            Spacer(Modifier.height(8.dp))
            val progress = vm.importProgress
            if (progress != null) {
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier.fillMaxWidth(),
                    color = NostromaColors.Amber
                )
            } else {
                LinearProgressIndicator(
                    modifier = Modifier.fillMaxWidth(),
                    color = NostromaColors.Amber
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(stringResource(R.string.importing), color = NostromaColors.InkMuted, fontSize = 12.sp)
        }
        Spacer(Modifier.height(10.dp))

        for (model in vm.allLocalModels()) {
            val installed = remember(revision, model.id) { vm.isLocalInstalled(model.id) }
            val selected = vm.selectedLocalModel == model.id
            val state = vm.downloads[model.id]
            LocalModelCard(
                model = model,
                installed = installed,
                selected = selected,
                state = state,
                onDownload = { requestDownload(model.id) },
                onCancel = { vm.cancelDownload(model.id) },
                onUse = { vm.selectLocalModel(model.id) },
                onDelete = { vm.deleteLocalModel(model.id) }
            )
        }

        Spacer(Modifier.height(8.dp))
        Text(
            stringResource(R.string.models_download_note),
            color = NostromaColors.InkMuted,
            fontSize = 12.sp
        )
        Spacer(Modifier.height(4.dp))
        Text(
            stringResource(R.string.models_note),
            color = NostromaColors.InkMuted,
            fontSize = 12.sp
        )
    }
}

@Composable
private fun LocalModelCard(
    model: LocalModel,
    installed: Boolean,
    selected: Boolean,
    state: ai.nostroma.android.data.DownloadState?,
    onDownload: () -> Unit,
    onCancel: () -> Unit,
    onUse: () -> Unit,
    onDelete: () -> Unit
) {
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = NostromaColors.Surface,
        border = BorderStroke(1.dp, if (selected) NostromaColors.Amber else NostromaColors.Line),
        modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp)
    ) {
        Column(Modifier.fillMaxWidth().padding(14.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(model.name, color = NostromaColors.Ink, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Spacer(Modifier.height(2.dp))
                    Text(model.summary, color = NostromaColors.InkMuted, fontSize = 13.sp)
                }
                Spacer(Modifier.width(8.dp))
                Text(formatBytes(model.sizeBytes), color = NostromaColors.InkMuted, fontSize = 12.sp)
            }
            if (state != null && state.active) {
                Spacer(Modifier.height(10.dp))
                LinearProgressIndicator(
                    progress = { state.fraction },
                    modifier = Modifier.fillMaxWidth(),
                    color = NostromaColors.Amber
                )
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "${formatBytes(state.downloaded)} / ${formatBytes(state.total)}",
                        color = NostromaColors.InkMuted,
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(onClick = onCancel, contentPadding = PaddingValues(horizontal = 10.dp)) {
                        Text(stringResource(R.string.cancel_download), fontSize = 12.sp)
                    }
                }
            } else {
                if (state?.error != null) {
                    Spacer(Modifier.height(8.dp))
                    Text(state.error, color = NostromaColors.Error, fontSize = 12.sp)
                }
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (installed) {
                        Text(
                            stringResource(R.string.installed),
                            color = NostromaColors.Green,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                        if (selected) {
                            OutlinedButton(onClick = {}, enabled = false) {
                                Text(stringResource(R.string.selected_model))
                            }
                        } else {
                            Button(
                                onClick = onUse,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = NostromaColors.Amber,
                                    contentColor = NostromaColors.Ink
                                )
                            ) { Text(stringResource(R.string.use_model)) }
                        }
                        OutlinedButton(onClick = onDelete) {
                            Text(stringResource(R.string.delete_model))
                        }
                    } else if (model.imported) {
                        Text(
                            stringResource(R.string.file_missing),
                            color = NostromaColors.Error,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedButton(onClick = onDelete) {
                            Text(stringResource(R.string.delete_model))
                        }
                    } else {
                        Spacer(Modifier.weight(1f))
                        Button(
                            onClick = onDownload,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = NostromaColors.Amber,
                                contentColor = NostromaColors.Ink
                            )
                        ) {
                            Text(stringResource(R.string.download))
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(
    vm: AppViewModel,
    modifier: Modifier = Modifier,
    onOpenPair: () -> Unit,
    onOpenModels: () -> Unit
) {
    var confirmUnpair by remember { mutableStateOf(false) }
    var showLocalSettings by remember { mutableStateOf(false) }
    Column(
        modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
    ) {
        Text(
            stringResource(R.string.tab_settings),
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(12.dp))

        Text(
            stringResource(R.string.settings_mode),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(4.dp))
        Text(
            stringResource(R.string.settings_mode_lead),
            color = NostromaColors.InkMuted,
            fontSize = 13.sp
        )
        Spacer(Modifier.height(8.dp))
        ModeSwitch(vm)
        Spacer(Modifier.height(20.dp))

        Text(
            stringResource(R.string.appearance),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(6.dp))
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = NostromaColors.Surface,
            border = BorderStroke(1.dp, NostromaColors.Line),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    stringResource(R.string.theme_dark),
                    color = NostromaColors.Ink,
                    fontSize = 14.sp,
                    modifier = Modifier.weight(1f)
                )
                Switch(checked = vm.darkTheme, onCheckedChange = { vm.toggleTheme() })
            }
        }
        Spacer(Modifier.height(20.dp))

        Text(
            stringResource(R.string.settings_remote),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(6.dp))
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = NostromaColors.Surface,
            border = BorderStroke(1.dp, NostromaColors.Line),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(14.dp)) {
                if (vm.paired) {
                    Text(vm.desktopName, color = NostromaColors.Ink, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                    Spacer(Modifier.height(2.dp))
                    Text(vm.desktopUrl, color = NostromaColors.InkMuted, fontSize = 13.sp)
                    if (vm.desktopVersion.isNotBlank()) {
                        Text("Nostroma ${vm.desktopVersion}", color = NostromaColors.InkMuted, fontSize = 12.sp)
                    }
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = onOpenPair) {
                            Text(stringResource(R.string.settings_pair_another), fontSize = 12.sp)
                        }
                        OutlinedButton(onClick = { confirmUnpair = true }) {
                            Text(stringResource(R.string.unpair), fontSize = 12.sp)
                        }
                    }
                } else {
                    Text(
                        stringResource(R.string.pair_lead),
                        color = NostromaColors.InkMuted,
                        fontSize = 13.sp
                    )
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = onOpenPair,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = NostromaColors.Amber,
                            contentColor = NostromaColors.Ink
                        )
                    ) { Text(stringResource(R.string.pair)) }
                }
            }
        }
        Spacer(Modifier.height(20.dp))

        Text(
            stringResource(R.string.settings_local),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(6.dp))
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = NostromaColors.Surface,
            border = BorderStroke(1.dp, NostromaColors.Line),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(14.dp)) {
                Text(stringResource(R.string.settings_local_body, vm.localBackend), color = NostromaColors.Ink, fontSize = 14.sp)
                Spacer(Modifier.height(6.dp))
                val localName = vm.localModelName(vm.selectedLocalModel)
                    ?: stringResource(R.string.local_model_none)
                Text(
                    stringResource(R.string.settings_local_model) + ": " + localName,
                    color = NostromaColors.InkMuted,
                    fontSize = 13.sp
                )
                Spacer(Modifier.height(4.dp))
                val threadsLabel = if (vm.localThreads == 0) {
                    stringResource(R.string.threads_auto)
                } else {
                    vm.localThreads.toString()
                }
                Text(
                    stringResource(R.string.local_settings_summary, vm.localContext, threadsLabel, vm.maxTokens),
                    color = NostromaColors.InkMuted,
                    fontSize = 13.sp
                )
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { showLocalSettings = true }) {
                        Text(stringResource(R.string.engine_settings))
                    }
                    OutlinedButton(onClick = onOpenModels) {
                        Text(stringResource(R.string.settings_manage_models))
                    }
                }
                if (vm.localLoaded) {
                    Spacer(Modifier.height(6.dp))
                    OutlinedButton(onClick = { vm.unloadLocalModel() }) {
                        Text(stringResource(R.string.unload_model))
                    }
                }
            }
        }
        Spacer(Modifier.height(20.dp))

        Text(
            stringResource(R.string.settings_about),
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            color = NostromaColors.Ink
        )
        Spacer(Modifier.height(6.dp))
        Text(
            stringResource(R.string.app_name) + " " + BuildConfig.VERSION_NAME,
            color = NostromaColors.Ink,
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium
        )
        Text(
            stringResource(R.string.settings_about_body),
            color = NostromaColors.InkMuted,
            fontSize = 13.sp
        )
    }

    if (confirmUnpair) {
        AlertDialog(
            onDismissRequest = { confirmUnpair = false },
            title = { Text(stringResource(R.string.unpair_title)) },
            text = { Text(stringResource(R.string.unpair_body)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmUnpair = false
                    vm.unpair()
                }) { Text(stringResource(R.string.unpair), color = NostromaColors.Error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmUnpair = false }) { Text(stringResource(R.string.cancel)) }
            }
        )
    }

    if (showLocalSettings) {
        LocalEngineSettingsDialog(vm = vm, onDismiss = { showLocalSettings = false })
    }
}

@Composable
private fun LocalEngineSettingsDialog(vm: AppViewModel, onDismiss: () -> Unit) {
    var contextSize by remember { mutableStateOf(vm.localContext) }
    var threads by remember { mutableStateOf(vm.localThreads) }
    var maxTokensText by remember { mutableStateOf(vm.maxTokens.coerceAtMost(vm.localContext).toString()) }
    var systemPrompt by remember { mutableStateOf(vm.localSystemPrompt) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.engine_settings)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(
                    stringResource(R.string.local_context),
                    color = NostromaColors.Ink,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (size in listOf(2048, 4096, 8192)) {
                        ChoiceChip(
                            label = size.toString(),
                            selected = contextSize == size,
                            onClick = {
                                contextSize = size
                                val current = maxTokensText.toIntOrNull() ?: vm.maxTokens
                                maxTokensText = current.coerceIn(32, size).toString()
                            }
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                Text(
                    stringResource(R.string.local_threads),
                    color = NostromaColors.Ink,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    ChoiceChip(
                        label = stringResource(R.string.threads_auto),
                        selected = threads == 0,
                        onClick = { threads = 0 }
                    )
                    for (n in listOf(2, 4, 6, 8)) {
                        ChoiceChip(
                            label = n.toString(),
                            selected = threads == n,
                            onClick = { threads = n }
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = maxTokensText,
                    onValueChange = { value ->
                        val digits = value.filter { ch -> ch.isDigit() }.take(4)
                        val parsed = digits.toIntOrNull()
                        maxTokensText = if (parsed != null && parsed > contextSize) contextSize.toString() else digits
                    },
                    label = { Text(stringResource(R.string.max_tokens)) },
                    supportingText = { Text(stringResource(R.string.max_tokens_limit, contextSize)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = systemPrompt,
                    onValueChange = { systemPrompt = it },
                    label = { Text(stringResource(R.string.system_prompt)) },
                    minLines = 2,
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    stringResource(R.string.local_settings_note),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val tokens = (maxTokensText.toIntOrNull() ?: vm.maxTokens).coerceIn(32, contextSize)
                vm.updateLocalEngineSettings(contextSize, threads, systemPrompt)
                vm.updateGenerationSettings(vm.temperature, vm.topP, tokens)
                onDismiss()
            }) { Text(stringResource(R.string.save)) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
        }
    )
}

@Composable
private fun ChoiceChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = if (selected) NostromaColors.Amber else NostromaColors.Surface,
        border = BorderStroke(1.dp, if (selected) NostromaColors.Amber else NostromaColors.Line),
        modifier = Modifier.clickable(onClick = onClick)
    ) {
        Text(
            label,
            color = NostromaColors.Ink,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)
        )
    }
}
