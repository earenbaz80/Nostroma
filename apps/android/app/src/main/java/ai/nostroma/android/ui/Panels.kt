package ai.nostroma.android.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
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
import ai.nostroma.android.data.DeviceInfo
import ai.nostroma.android.data.LocalModel
import ai.nostroma.android.data.UpdateCheck
import ai.nostroma.android.data.UpdateChecker
import ai.nostroma.android.data.formatBytes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import java.util.Locale

@Composable
fun ModeSwitch(vm: AppViewModel, modifier: Modifier = Modifier, compact: Boolean = false) {
    Row(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(if (compact) 0.dp else 8.dp)
    ) {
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
            modifier = modifier.height(38.dp),
            shape = RectangleShape,
            contentPadding = PaddingValues(horizontal = 6.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = NostromaColors.Amber,
                contentColor = NostromaColors.OnAmber
            )
        ) {
            Text(label, maxLines = 1, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        }
    } else {
        OutlinedButton(
            onClick = onClick,
            modifier = modifier.height(38.dp),
            shape = RectangleShape,
            contentPadding = PaddingValues(horizontal = 6.dp),
            border = BorderStroke(1.dp, NostromaColors.Line)
        ) {
            Text(label, maxLines = 1, fontSize = 12.sp, color = NostromaColors.Ink)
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
    showModeSwitch: Boolean,
    sidebarNav: (@Composable () -> Unit)? = null,
    sidebarFooter: (@Composable () -> Unit)? = null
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
    Column(
        modifier
            .then(if (sidebarNav != null) Modifier.background(NostromaColors.PaperDark) else Modifier)
            .padding(horizontal = 12.dp)
    ) {
        if (sidebarNav != null) {
            sidebarNav()
            Row(
                Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 2.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                SectionLabel(stringResource(R.string.tab_chats), Modifier.weight(1f))
                IconButton(
                    onClick = { vm.refreshChats() },
                    enabled = !vm.loadingChats,
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        Icons.Default.Refresh,
                        stringResource(R.string.refresh),
                        tint = NostromaColors.InkMuted,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        } else {
            Row(
                Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                NostromaBrand(markSize = 26.dp, modifier = Modifier.weight(1f))
                IconButton(onClick = { vm.refreshChats() }, enabled = !vm.loadingChats) {
                    Icon(Icons.Default.Refresh, stringResource(R.string.refresh))
                }
            }
            Row(
                Modifier.fillMaxWidth().padding(bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        stringResource(R.string.tab_chats),
                        style = MaterialTheme.typography.titleMedium,
                        color = NostromaColors.Ink
                    )
                    Text(
                        if (vm.mode == AppMode.REMOTE) vm.desktopName else stringResource(R.string.mode_local),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp
                    )
                }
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
            placeholder = { Text(stringResource(R.string.search_chats), fontSize = 12.sp) },
            leadingIcon = {
                Icon(Icons.Default.Search, null, modifier = Modifier.size(17.dp), tint = NostromaColors.InkMuted)
            },
            shape = RectangleShape,
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = NostromaColors.Surface,
                unfocusedContainerColor = NostromaColors.Surface,
                focusedBorderColor = NostromaColors.Focus,
                unfocusedBorderColor = NostromaColors.Line,
                focusedTextColor = NostromaColors.Ink,
                unfocusedTextColor = NostromaColors.Ink,
                cursorColor = NostromaColors.Amber,
                focusedLeadingIconColor = NostromaColors.InkMuted,
                unfocusedLeadingIconColor = NostromaColors.InkMuted
            )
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
                            showLocalActions = true,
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
        if (sidebarNav == null) {
            Button(
                onClick = onNewChat,
                shape = RectangleShape,
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp).height(42.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = NostromaColors.Amber,
                    contentColor = NostromaColors.OnAmber
                )
            ) {
                Icon(Icons.Default.Add, null, modifier = Modifier.height(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(stringResource(R.string.new_chat), fontWeight = FontWeight.SemiBold)
            }
        } else if (sidebarFooter != null) {
            Spacer(Modifier.height(4.dp))
            sidebarFooter()
            Spacer(Modifier.height(10.dp))
        }
    }

    renameTarget?.let { target ->
        var text by remember(target.id) { mutableStateOf(target.title) }
        AlertDialog(
            shape = RectangleShape,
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
            shape = RectangleShape,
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
        shape = RectangleShape,
        color = if (selected) NostromaColors.Surface else Color.Transparent,
        border = if (selected) BorderStroke(1.dp, NostromaColors.Line) else null,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick)
    ) {
        Row(
            Modifier.padding(start = 8.dp, end = 0.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(Modifier.weight(1f).padding(vertical = 2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (chat.pinned) {
                        Box(
                            Modifier
                                .size(6.dp)
                                .background(NostromaColors.Amber)
                        )
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(
                        chat.title,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (chat.archived) NostromaColors.InkMuted else NostromaColors.Ink,
                        fontSize = 13.sp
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
    Column(modifier.fillMaxSize()) {
        ScreenHeader(
            title = stringResource(R.string.tab_models),
            subtitle = if (vm.mode == AppMode.REMOTE) vm.desktopName
            else vm.localBackend + " · " + stringResource(R.string.mode_local)
        )
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(16.dp)
        ) {
            SectionLabel(stringResource(R.string.mode_local))
            Spacer(Modifier.height(6.dp))
            Text(
                stringResource(R.string.models_local),
                style = MaterialTheme.typography.titleMedium,
                color = NostromaColors.Ink
            )
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.models_local_lead),
                color = NostromaColors.InkMuted,
                fontSize = 12.sp,
                lineHeight = 18.sp
            )
            Spacer(Modifier.height(12.dp))

            OutlinedButton(
                onClick = { importLauncher.launch(arrayOf("*/*")) },
                enabled = !vm.importing,
                shape = RectangleShape,
                border = BorderStroke(1.dp, NostromaColors.Line),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = NostromaColors.Ink)
            ) {
                Text(stringResource(R.string.import_gguf), fontSize = 12.sp)
            }
            if (vm.importing) {
                Spacer(Modifier.height(8.dp))
                val progress = vm.importProgress
                if (progress != null) {
                    LinearProgressIndicator(
                        progress = { progress },
                        modifier = Modifier.fillMaxWidth(),
                        color = NostromaColors.Amber,
                        trackColor = NostromaColors.PaperDark
                    )
                } else {
                    LinearProgressIndicator(
                        modifier = Modifier.fillMaxWidth(),
                        color = NostromaColors.Amber,
                        trackColor = NostromaColors.PaperDark
                    )
                }
                Spacer(Modifier.height(4.dp))
                Text(stringResource(R.string.importing), color = NostromaColors.InkMuted, fontSize = 12.sp)
            }
            Spacer(Modifier.height(12.dp))

            for (model in vm.allLocalModels()) {
                val installed = remember(revision, model.id) { vm.isLocalInstalled(model.id) }
                val selected = vm.selectedLocalModel == model.id
                val loaded = vm.isLocalModelLoaded(model.id)
                val state = vm.downloads[model.id]
                LocalModelCard(
                    model = model,
                    installed = installed,
                    selected = selected,
                    loaded = loaded,
                    loading = vm.modelLoading && vm.loadingLocalModelId == model.id,
                    loadEnabled = installed && !loaded && !vm.modelLoading && !vm.generating,
                    ejectEnabled = loaded && !vm.generating && !vm.modelLoading,
                    actionsEnabled = !vm.generating && !vm.modelLoading,
                    state = state,
                    onDownload = { requestDownload(model.id) },
                    onCancel = { vm.cancelDownload(model.id) },
                    onUse = { vm.selectLocalModel(model.id) },
                    onLoad = { vm.loadLocalModel(model.id) },
                    onEject = { vm.unloadLocalModel() },
                    onDelete = { vm.deleteLocalModel(model.id) }
                )
            }

            Spacer(Modifier.height(8.dp))
            SectionLabel(stringResource(R.string.notes))
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.models_download_note),
                color = NostromaColors.InkMuted,
                fontSize = 11.sp,
                lineHeight = 16.sp
            )
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.models_note),
                color = NostromaColors.InkMuted,
                fontSize = 11.sp,
                lineHeight = 16.sp
            )
        }
    }
}

@Composable
private fun LocalModelCard(
    model: LocalModel,
    installed: Boolean,
    selected: Boolean,
    loaded: Boolean,
    loading: Boolean,
    loadEnabled: Boolean,
    ejectEnabled: Boolean,
    actionsEnabled: Boolean,
    state: ai.nostroma.android.data.DownloadState?,
    onDownload: () -> Unit,
    onCancel: () -> Unit,
    onUse: () -> Unit,
    onLoad: () -> Unit,
    onEject: () -> Unit,
    onDelete: () -> Unit
) {
    NostromaCard(selected = selected, modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
        Column(Modifier.fillMaxWidth().padding(14.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(model.name, color = NostromaColors.Ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Spacer(Modifier.height(3.dp))
                    Text(model.summary, color = NostromaColors.InkMuted, fontSize = 12.sp, lineHeight = 17.sp)
                    Spacer(Modifier.height(6.dp))
                    Text(formatBytes(model.sizeBytes), color = NostromaColors.InkMuted, fontSize = 11.sp)
                }
                if (selected || loaded) {
                    Spacer(Modifier.width(8.dp))
                    when {
                        selected && loaded -> NostromaBadge(stringResource(R.string.selected_model), NostromaColors.AmberDark)
                        loaded -> NostromaBadge(stringResource(R.string.status_loaded), NostromaColors.Green)
                        else -> NostromaBadge(stringResource(R.string.selected_not_loaded), NostromaColors.InkMuted)
                    }
                }
            }
            if (loading) {
                Spacer(Modifier.height(10.dp))
                LinearProgressIndicator(
                    modifier = Modifier.fillMaxWidth(),
                    color = NostromaColors.Amber,
                    trackColor = NostromaColors.PaperDark
                )
                Spacer(Modifier.height(6.dp))
                Text(stringResource(R.string.loading_model), color = NostromaColors.InkMuted, fontSize = 11.sp)
            }
            if (state != null && state.active) {
                Spacer(Modifier.height(10.dp))
                LinearProgressIndicator(
                    progress = { state.fraction },
                    modifier = Modifier.fillMaxWidth(),
                    color = NostromaColors.Amber,
                    trackColor = NostromaColors.PaperDark
                )
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "${formatBytes(state.downloaded)} / ${formatBytes(state.total)}",
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedButton(
                        onClick = onCancel,
                        shape = RectangleShape,
                        border = BorderStroke(1.dp, NostromaColors.Line),
                        contentPadding = PaddingValues(horizontal = 10.dp)
                    ) {
                        Text(stringResource(R.string.cancel_download), fontSize = 11.sp)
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
                        NostromaBadge(stringResource(R.string.installed), NostromaColors.Green)
                        Spacer(Modifier.weight(1f))
                        if (!selected) {
                            OutlinedButton(
                                onClick = onUse,
                                enabled = actionsEnabled,
                                shape = RectangleShape,
                                border = BorderStroke(1.dp, NostromaColors.Line),
                                contentPadding = PaddingValues(horizontal = 12.dp)
                            ) {
                                Text(stringResource(R.string.use_model), fontSize = 12.sp, color = NostromaColors.Ink)
                            }
                        }
                        if (!loaded) {
                            Button(
                                onClick = onLoad,
                                enabled = loadEnabled,
                                shape = RectangleShape,
                                contentPadding = PaddingValues(horizontal = 12.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = NostromaColors.Amber,
                                    contentColor = NostromaColors.OnAmber
                                )
                            ) { Text(stringResource(R.string.load_model), fontSize = 12.sp) }
                        }
                        if (loaded) {
                            OutlinedButton(
                                onClick = onEject,
                                enabled = ejectEnabled,
                                shape = RectangleShape,
                                border = BorderStroke(1.dp, NostromaColors.Line),
                                contentPadding = PaddingValues(horizontal = 12.dp)
                            ) {
                                Text(stringResource(R.string.eject_model), fontSize = 12.sp, color = NostromaColors.Ink)
                            }
                        }
                        OutlinedButton(
                            onClick = onDelete,
                            enabled = actionsEnabled,
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.delete_model), fontSize = 12.sp, color = NostromaColors.Ink)
                        }
                    } else if (model.imported) {
                        Text(
                            stringResource(R.string.file_missing),
                            color = NostromaColors.Error,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedButton(
                            onClick = onDelete,
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.delete_model), fontSize = 12.sp, color = NostromaColors.Ink)
                        }
                    } else {
                        Spacer(Modifier.weight(1f))
                        Button(
                            onClick = onDownload,
                            shape = RectangleShape,
                            contentPadding = PaddingValues(horizontal = 14.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = NostromaColors.Amber,
                                contentColor = NostromaColors.OnAmber
                            )
                        ) {
                            Text(stringResource(R.string.download), fontSize = 12.sp)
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
    val context = LocalContext.current
    val nonoSpeaker = rememberNonoSpeaker()
    var section by rememberSaveable { mutableStateOf("appearance") }
    val scroll = rememberScrollState()
    LaunchedEffect(section) { scroll.scrollTo(0) }
    Column(modifier.fillMaxSize()) {
        ScreenHeader(
            title = stringResource(R.string.tab_settings),
            subtitle = if (vm.mode == AppMode.REMOTE) vm.desktopName
            else vm.localBackend + " · " + stringResource(R.string.mode_local)
        )
        SettingsSectionTabs(selected = section, onSelect = { section = it })
        if (section == "guide") {
            GuideContent(modifier = Modifier.weight(1f).fillMaxWidth())
        } else {
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(scroll)
                .padding(16.dp)
        ) {
            if (section == "appearance") {
                SettingsSectionTitle(stringResource(R.string.appearance))
                Spacer(Modifier.height(8.dp))
                SettingsFold(title = stringResource(R.string.settings_general_fold)) {
                    SettingsSwitchRow(
                        label = stringResource(R.string.theme_dark),
                        checked = vm.darkTheme,
                        onCheckedChange = { vm.toggleTheme() }
                    )
                    HorizontalDivider(color = NostromaColors.LineSoft)
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            stringResource(R.string.spacing),
                            color = NostromaColors.Ink,
                            fontSize = 13.sp,
                            modifier = Modifier.weight(1f)
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            ChoiceChip(
                                label = stringResource(R.string.comfortable),
                                selected = !vm.compactMode,
                                onClick = { if (vm.compactMode) vm.toggleCompactMode() }
                            )
                            ChoiceChip(
                                label = stringResource(R.string.compact),
                                selected = vm.compactMode,
                                onClick = { if (!vm.compactMode) vm.toggleCompactMode() }
                            )
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                SettingsFold(title = stringResource(R.string.settings_reading_fold)) {
                    SettingsSwitchRow(
                        label = stringResource(R.string.crt_effect),
                        checked = vm.crtEffect,
                        onCheckedChange = { vm.toggleCrtEffect() }
                    )
                    HorizontalDivider(color = NostromaColors.LineSoft)
                    SettingsSwitchRow(
                        label = stringResource(R.string.nono_voice_notices),
                        checked = vm.nonoVoice,
                        onCheckedChange = { vm.saveNonoVoice(it) }
                    )
                    Text(
                        stringResource(R.string.nono_voice_notices_hint),
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        lineHeight = 16.sp,
                        modifier = Modifier.padding(start = 14.dp, end = 14.dp, bottom = 6.dp)
                    )
                    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 8.dp)) {
                        OutlinedButton(
                            onClick = { nonoSpeaker.speak(context.getString(R.string.nono_voice_done)) },
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.nono_voice_sample), fontSize = 11.sp, color = NostromaColors.Ink)
                        }
                    }
                }
            }

            if (section == "models") {
                val localName = vm.localModelName(vm.selectedLocalModel)
                    ?: stringResource(R.string.local_model_none)
                val localInUse = vm.selectedLocalModel.isNotBlank() && vm.isLocalModelLoaded(vm.selectedLocalModel)
                SettingsSectionTitle(stringResource(R.string.tab_models))
                Spacer(Modifier.height(4.dp))
                Text(
                    stringResource(R.string.settings_models_lead),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
                Spacer(Modifier.height(8.dp))
                NostromaCard {
                    Column(Modifier.padding(14.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                if (vm.mode == AppMode.REMOTE) {
                                    vm.remoteModels.firstOrNull { it.id == vm.selectedRemoteModel }?.name
                                        ?: stringResource(R.string.local_model_none)
                                } else localName,
                                color = NostromaColors.Ink,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier.weight(1f)
                            )
                            NostromaBadge(
                                when {
                                    vm.mode == AppMode.REMOTE -> stringResource(R.string.mode_remote)
                                    localInUse -> stringResource(R.string.selected_model)
                                    vm.selectedLocalModel.isNotBlank() -> stringResource(R.string.selected_not_loaded)
                                    else -> stringResource(R.string.status_available)
                                },
                                when {
                                    vm.mode == AppMode.REMOTE -> NostromaColors.AmberDark
                                    localInUse -> NostromaColors.Green
                                    else -> NostromaColors.InkMuted
                                }
                            )
                        }
                        if (vm.mode == AppMode.LOCAL) {
                            Spacer(Modifier.height(4.dp))
                            val threadsLabel = if (vm.localThreads == 0) stringResource(R.string.threads_auto) else vm.localThreads.toString()
                            Text(
                                stringResource(R.string.local_settings_summary, vm.localContext, threadsLabel, vm.maxTokens),
                                color = NostromaColors.InkMuted,
                                fontSize = 11.sp
                            )
                        }
                        Spacer(Modifier.height(10.dp))
                        OutlinedButton(
                            onClick = onOpenModels,
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.settings_manage_models), fontSize = 11.sp, color = NostromaColors.Ink)
                        }
                    }
                }
            }

            if (section == "storage") {
                val snapshot = remember { DeviceInfo.read(context) }
                SettingsSectionTitle(stringResource(R.string.settings_storage))
                Spacer(Modifier.height(4.dp))
                Text(
                    stringResource(R.string.settings_storage_lead),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
                Spacer(Modifier.height(8.dp))
                NostromaCard {
                    Column(Modifier.padding(14.dp)) {
                        ProgressRow(
                            stringResource(R.string.storage_device),
                            snapshot.storageFraction * 100.0,
                            formatBytes(snapshot.usedStorageBytes) + " / " + formatBytes(snapshot.totalStorageBytes)
                        )
                        Spacer(Modifier.height(4.dp))
                        KeyValueRow(stringResource(R.string.storage_free), formatBytes(snapshot.freeStorageBytes))
                        KeyValueRow(
                            stringResource(R.string.disk_usage),
                            formatBytes(snapshot.modelsBytes) + " · " + snapshot.modelFiles
                        )
                        Spacer(Modifier.height(6.dp))
                        OutlinedButton(
                            onClick = onOpenModels,
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.settings_manage_models), fontSize = 11.sp, color = NostromaColors.Ink)
                        }
                    }
                }
            }

            if (section == "phone") {
                SettingsSectionTitle(stringResource(R.string.settings_phone))
                Spacer(Modifier.height(4.dp))
                Text(
                    stringResource(R.string.settings_phone_lead),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
                Spacer(Modifier.height(8.dp))
                NostromaCard {
                    Column(Modifier.padding(14.dp)) {
                        SectionLabel(stringResource(R.string.settings_mode))
                        Spacer(Modifier.height(4.dp))
                        Text(
                            stringResource(R.string.settings_mode_lead),
                            color = NostromaColors.InkMuted,
                            fontSize = 12.sp,
                            lineHeight = 18.sp
                        )
                        Spacer(Modifier.height(8.dp))
                        ModeSwitch(vm)
                    }
                }
                Spacer(Modifier.height(12.dp))
                SectionLabel(stringResource(R.string.settings_remote))
                Spacer(Modifier.height(6.dp))
                NostromaCard {
                Column(Modifier.padding(14.dp)) {
                    if (vm.paired) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                vm.desktopName,
                                color = NostromaColors.Ink,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 15.sp,
                                modifier = Modifier.weight(1f)
                            )
                            NostromaBadge(stringResource(R.string.paired), NostromaColors.Green)
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(vm.desktopUrl, color = NostromaColors.InkMuted, fontSize = 12.sp)
                        if (vm.desktopVersion.isNotBlank()) {
                            Text("Nostroma ${vm.desktopVersion}", color = NostromaColors.InkMuted, fontSize = 11.sp)
                        }
                        Spacer(Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = onOpenPair,
                                shape = RectangleShape,
                                border = BorderStroke(1.dp, NostromaColors.Line),
                                contentPadding = PaddingValues(horizontal = 12.dp)
                            ) {
                                Text(stringResource(R.string.settings_pair_another), fontSize = 11.sp, color = NostromaColors.Ink)
                            }
                            OutlinedButton(
                                onClick = { confirmUnpair = true },
                                shape = RectangleShape,
                                border = BorderStroke(1.dp, NostromaColors.Line),
                                contentPadding = PaddingValues(horizontal = 12.dp)
                            ) {
                                Text(stringResource(R.string.unpair), fontSize = 11.sp, color = NostromaColors.Error)
                            }
                        }
                    } else {
                        Text(
                            stringResource(R.string.pair_lead),
                            color = NostromaColors.InkMuted,
                            fontSize = 12.sp,
                            lineHeight = 18.sp
                        )
                        Spacer(Modifier.height(10.dp))
                        Button(
                            onClick = onOpenPair,
                            shape = RectangleShape,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = NostromaColors.Amber,
                                contentColor = NostromaColors.OnAmber
                            )
                        ) { Text(stringResource(R.string.pair)) }
                    }
                }
            }
            Spacer(Modifier.height(20.dp))
            }

            if (section == "engine") {
                SettingsSectionTitle(stringResource(R.string.tab_engine))
                Spacer(Modifier.height(4.dp))
                Text(
                    stringResource(R.string.settings_engine_lead),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    lineHeight = 18.sp
                )
                Spacer(Modifier.height(8.dp))
                PhoneUsageCard()
                Spacer(Modifier.height(12.dp))
                NostromaCard {
                Column(Modifier.padding(14.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            stringResource(R.string.settings_local_body, vm.localBackend),
                            color = NostromaColors.Ink,
                            fontSize = 13.sp,
                            modifier = Modifier.weight(1f)
                        )
                        NostromaBadge(
                            if (vm.localLoaded) stringResource(R.string.status_loaded)
                            else stringResource(R.string.no_model_loaded),
                            if (vm.localLoaded) NostromaColors.Green else NostromaColors.InkMuted
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    val localName = vm.localModelName(vm.selectedLocalModel)
                        ?: stringResource(R.string.local_model_none)
                    Text(
                        stringResource(R.string.settings_local_model) + ": " + localName,
                        color = NostromaColors.InkSoft,
                        fontSize = 12.sp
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
                        fontSize = 11.sp
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(
                            onClick = { showLocalSettings = true },
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.engine_settings), fontSize = 11.sp, color = NostromaColors.Ink)
                        }
                        OutlinedButton(
                            onClick = onOpenModels,
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.settings_manage_models), fontSize = 11.sp, color = NostromaColors.Ink)
                        }
                    }
                    if (vm.localLoaded) {
                        Spacer(Modifier.height(6.dp))
                        OutlinedButton(
                            onClick = { vm.unloadLocalModel() },
                            shape = RectangleShape,
                            border = BorderStroke(1.dp, NostromaColors.Line),
                            contentPadding = PaddingValues(horizontal = 12.dp)
                        ) {
                            Text(stringResource(R.string.unload_model), fontSize = 11.sp, color = NostromaColors.Ink)
                        }
                    }
                }
            }
            }

            if (section == "about") {
                SettingsSectionTitle(stringResource(R.string.settings_about))
                Spacer(Modifier.height(8.dp))
                NostromaCard {
                Column(Modifier.padding(14.dp)) {
                    NostromaBrand(markSize = 24.dp)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        stringResource(R.string.app_name) + " " + BuildConfig.VERSION_NAME,
                        color = NostromaColors.Ink,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Spacer(Modifier.height(3.dp))
                    Text(
                        stringResource(R.string.settings_about_body),
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        lineHeight = 17.sp
                    )
                    AboutUpdateCheck()
                }
            }
            }
        }
        }
    }

    if (confirmUnpair) {
        AlertDialog(
            shape = RectangleShape,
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
private fun AboutUpdateCheck() {
    val context = LocalContext.current
    var attempt by remember { mutableStateOf(0) }
    var checking by remember { mutableStateOf(true) }
    var result by remember { mutableStateOf<UpdateCheck?>(null) }
    LaunchedEffect(attempt) {
        checking = true
        result = null
        val checked = withContext(Dispatchers.IO) { UpdateChecker.check(BuildConfig.VERSION_NAME) }
        result = checked
        checking = false
    }
    Spacer(Modifier.height(10.dp))
    if (checking) {
        Text(
            stringResource(R.string.settings_update_checking),
            color = NostromaColors.InkMuted,
            fontSize = 11.sp
        )
    } else {
        when (val checked = result) {
            is UpdateCheck.Available -> {
                Text(
                    stringResource(R.string.settings_update_available, checked.version),
                    color = NostromaColors.AmberDark,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(
                        onClick = {
                            runCatching {
                                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(checked.url)))
                            }
                        },
                        shape = RectangleShape,
                        border = BorderStroke(1.dp, NostromaColors.AmberDark),
                        contentPadding = PaddingValues(horizontal = 12.dp)
                    ) {
                        Text(stringResource(R.string.download), fontSize = 11.sp, color = NostromaColors.Ink)
                    }
                    TextButton(onClick = { attempt++ }) {
                        Text(stringResource(R.string.refresh), fontSize = 11.sp, color = NostromaColors.InkMuted)
                    }
                }
            }
            UpdateCheck.UpToDate -> Text(
                stringResource(R.string.settings_update_latest),
                color = NostromaColors.InkMuted,
                fontSize = 11.sp
            )
            UpdateCheck.NoRelease -> Text(
                stringResource(R.string.settings_update_no_release),
                color = NostromaColors.InkMuted,
                fontSize = 11.sp
            )
            else -> {
                Text(
                    stringResource(R.string.settings_update_failed),
                    color = NostromaColors.InkMuted,
                    fontSize = 11.sp
                )
                Spacer(Modifier.height(4.dp))
                TextButton(onClick = { attempt++ }) {
                    Text(stringResource(R.string.refresh), fontSize = 11.sp, color = NostromaColors.AmberDark)
                }
            }
        }
    }
}

@Composable
private fun SettingsSectionTabs(selected: String, onSelect: (String) -> Unit) {
    val tabs = listOf(
        "appearance" to R.string.appearance,
        "guide" to R.string.guide_title,
        "models" to R.string.tab_models,
        "storage" to R.string.settings_storage,
        "engine" to R.string.tab_engine,
        "phone" to R.string.settings_phone,
        "about" to R.string.settings_about
    )
    Row(
        Modifier
            .fillMaxWidth()
            .background(NostromaColors.Surface)
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        for ((id, labelRes) in tabs) {
            val active = selected == id
            Surface(
                shape = RectangleShape,
                color = if (active) NostromaColors.Paper else Color.Transparent,
                border = BorderStroke(1.dp, if (active) NostromaColors.Line else Color.Transparent),
                modifier = Modifier.clickable { onSelect(id) }
            ) {
                Text(
                    stringResource(labelRes),
                    color = if (active) NostromaColors.Ink else NostromaColors.InkMuted,
                    fontSize = 12.sp,
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                )
            }
        }
    }
    HorizontalDivider(color = NostromaColors.LineSoft)
}

@Composable
private fun SettingsSectionTitle(text: String) {
    Text(
        text,
        color = NostromaColors.Ink,
        fontSize = 15.sp,
        fontWeight = FontWeight.SemiBold
    )
}

@Composable
private fun PhoneUsageCard() {
    val context = LocalContext.current
    var snapshot by remember { mutableStateOf(DeviceInfo.read(context)) }
    LaunchedEffect(Unit) {
        while (isActive) {
            snapshot = DeviceInfo.read(context)
            delay(3000)
        }
    }
    InfoCard(title = stringResource(R.string.device_usage)) {
        ProgressRow(
            stringResource(R.string.gpu_load),
            snapshot.gpuLoadPercent?.toDouble(),
            snapshot.gpuLoadPercent?.let { String.format(Locale.US, "%.0f%%", it) } ?: "–"
        )
        val gpuInfo = buildString {
            snapshot.gpuModel?.takeIf { it.isNotBlank() }?.let { append(it) }
            snapshot.gpuClockMhz?.let {
                if (isNotEmpty()) append(" · ")
                append("$it MHz")
            }
        }.ifBlank { "–" }
        KeyValueRow(stringResource(R.string.gpu_model), gpuInfo)
        ProgressRow(
            stringResource(R.string.ram),
            snapshot.ramFraction * 100.0,
            formatBytes(snapshot.usedRamBytes) + " / " + formatBytes(snapshot.totalRamBytes)
        )
        KeyValueRow(stringResource(R.string.available), formatBytes(snapshot.availRamBytes))
        ProgressRow(
            stringResource(R.string.storage_device),
            snapshot.storageFraction * 100.0,
            formatBytes(snapshot.usedStorageBytes) + " / " + formatBytes(snapshot.totalStorageBytes)
        )
        KeyValueRow(stringResource(R.string.storage_free), formatBytes(snapshot.freeStorageBytes))
        KeyValueRow(
            stringResource(R.string.disk_usage),
            formatBytes(snapshot.modelsBytes) + " · " + snapshot.modelFiles
        )
    }
}

@Composable
private fun SettingsFold(title: String, content: @Composable ColumnScope.() -> Unit) {
    var open by rememberSaveable(title) { mutableStateOf(true) }
    NostromaCard {
        Column {
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable { open = !open }
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    title,
                    color = NostromaColors.Ink,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f)
                )
                Icon(
                    Icons.Default.KeyboardArrowDown,
                    null,
                    tint = NostromaColors.InkMuted,
                    modifier = Modifier.size(18.dp).rotate(if (open) 180f else 0f)
                )
            }
            if (open) {
                HorizontalDivider(color = NostromaColors.LineSoft)
                content()
            }
        }
    }
}

@Composable
private fun SettingsSwitchRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            label,
            color = NostromaColors.Ink,
            fontSize = 13.sp,
            modifier = Modifier.weight(1f)
        )
        SquareSwitch(checked = checked, onCheckedChange = onCheckedChange)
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
                                maxTokensText = current.coerceIn(0, size).toString()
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
                    shape = RectangleShape,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = systemPrompt,
                    onValueChange = { systemPrompt = it },
                    label = { Text(stringResource(R.string.system_prompt)) },
                    shape = RectangleShape,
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
                val tokens = (maxTokensText.toIntOrNull() ?: vm.maxTokens).coerceIn(0, contextSize)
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
        shape = RectangleShape,
        color = if (selected) NostromaColors.Amber else NostromaColors.Surface,
        border = BorderStroke(1.dp, if (selected) NostromaColors.Amber else NostromaColors.Line),
        modifier = Modifier.clickable(onClick = onClick)
    ) {
        Text(
            label,
            color = if (selected) NostromaColors.OnAmber else NostromaColors.Ink,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)
        )
    }
}
