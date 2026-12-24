package ai.nostroma.android.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Face
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo
import ai.nostroma.android.AppMode
import ai.nostroma.android.AppViewModel
import ai.nostroma.android.R
import ai.nostroma.android.data.ChatSummary
import ai.nostroma.android.data.WorkspaceInfo
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import java.util.Locale
import kotlin.math.roundToInt

// Desktop shell metrics (apps/host/src/styles/app.css + instrument-shell.css)
private val NavWidth = 248.dp
private val NavRailWidth = 56.dp
private val ToolbarHeight = 44.dp
private val NavTopHeight = 48.dp

@Composable
fun NostromaApp(vm: AppViewModel) {
    val fold = rememberFoldingFeature()
    val density = LocalDensity.current
    val verticalHinge = fold?.takeIf {
        it.isSeparating && it.orientation == FoldingFeature.Orientation.VERTICAL
    }
    val hingeLeft = verticalHinge?.let { with(density) { it.bounds.left.toDp() } } ?: 0.dp
    val hingeWidth = verticalHinge?.let { with(density) { it.bounds.width().toDp() } } ?: 0.dp
    val hingeRight = verticalHinge?.let { with(density) { it.bounds.right.toDp() } } ?: 0.dp

    NostromaTheme(dark = vm.darkTheme, compact = vm.compactMode) {
        Box(
            Modifier
                .fillMaxSize()
                .background(NostromaColors.Paper)
                .systemBarsPadding()
                .imePadding()
        ) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val foldSplit = verticalHinge != null && maxWidth >= 600.dp
                val expanded = foldSplit || maxWidth >= 768.dp
                val docked = maxWidth >= 1024.dp && !foldSplit
                val rail = vm.sidebarRail
                val navSlotWidth = if (rail) NavRailWidth else NavWidth
                var tab by rememberSaveable { mutableStateOf(0) }
                var showPair by rememberSaveable { mutableStateOf(false) }
                var workbenchOpen by rememberSaveable { mutableStateOf(false) }
                var workbenchTab by rememberSaveable { mutableStateOf("live") }
                var navOpen by rememberSaveable { mutableStateOf(false) }
                var userWbWidth by rememberSaveable { mutableStateOf(vm.workbenchWidth) }
                val needPair = vm.mode == AppMode.REMOTE && !vm.paired
                val isRemote = vm.mode == AppMode.REMOTE
                val foldLeftPane = if (foldSplit) {
                    if (rail) NavRailWidth else hingeLeft.coerceIn(220.dp, 360.dp)
                } else {
                    navSlotWidth
                }

                LaunchedEffect(vm.mode) {
                    if (!isRemote && (tab in 2..5 || tab == 8)) tab = 0
                }
                val lifecycleOwner = LocalLifecycleOwner.current
                // Refresh only what the visible screen shows. The tasks screen polls itself.
                val sidebarShown = expanded || navOpen
                val syncChats = sidebarShown || tab == 0
                val syncTasks = sidebarShown && !rail && tab != 4
                val syncWorkspaces = (sidebarShown && !rail) || tab == 0 || tab == 5
                LaunchedEffect(
                    isRemote, vm.paired, syncChats, syncTasks, syncWorkspaces, lifecycleOwner
                ) {
                    if (isRemote && vm.paired && (syncChats || syncTasks || syncWorkspaces)) {
                        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                            while (isActive) {
                                vm.syncRemote(syncChats, syncTasks, syncWorkspaces)
                                delay(3000)
                            }
                        }
                    }
                }
                LaunchedEffect(tab, vm.activeChat?.id) {
                    navOpen = false
                }
                BackHandler(enabled = navOpen && !expanded) { navOpen = false }
                BackHandler(enabled = workbenchOpen && !docked) { workbenchOpen = false }

                fun selectTab(next: Int) {
                    tab = next
                    navOpen = false
                }

                val openChat = { summary: ChatSummary ->
                    tab = 0
                    navOpen = false
                    vm.openChat(summary)
                }
                val newChat = {
                    tab = 0
                    navOpen = false
                    vm.newChat()
                }
                val toggleWorkbench = {
                    workbenchOpen = !workbenchOpen
                    navOpen = false
                }

                val screenWidth = maxWidth
                if (isRemote && (needPair || showPair)) {
                    PairScreen(
                        vm = vm,
                        canClose = vm.paired,
                        onClose = { showPair = false },
                        onPaired = { showPair = false }
                    )
                } else if (expanded) {
                    Box(Modifier.fillMaxSize()) {
                        Row(Modifier.fillMaxSize()) {
                            if (foldSplit) {
                                Box(Modifier.width(foldLeftPane).fillMaxHeight()) {
                                    DesktopSidebar(
                                        vm = vm,
                                        tab = tab,
                                        isRemote = isRemote,
                                        rail = rail,
                                        workbenchOpen = workbenchOpen,
                                        navWidth = foldLeftPane,
                                        onSelect = ::selectTab,
                                        onNewChat = newChat,
                                        onOpenChat = openChat,
                                        onToggleRail = { vm.toggleSidebarRail() },
                                        onToggleWorkbench = toggleWorkbench
                                    )
                                }
                                Spacer(Modifier.width(hingeWidth).fillMaxHeight().background(NostromaColors.PaperDark))
                                Box(Modifier.weight(1f).fillMaxHeight()) {
                                    MainContent(
                                        vm = vm,
                                        tab = tab,
                                        isRemote = isRemote,
                                        expanded = true,
                                        onSelectTab = ::selectTab,
                                        onOpenSidebar = null,
                                        onNewChat = newChat,
                                        onToggleWorkbench = toggleWorkbench,
                                        onOpenPair = {
                                            if (vm.paired) showPair = true else vm.switchMode(AppMode.REMOTE)
                                        }
                                    )
                                }
                            } else {
                                DesktopSidebar(
                                    vm = vm,
                                    tab = tab,
                                    isRemote = isRemote,
                                    rail = rail,
                                    workbenchOpen = workbenchOpen,
                                    navWidth = navSlotWidth,
                                    onSelect = ::selectTab,
                                    onNewChat = newChat,
                                    onOpenChat = openChat,
                                    onToggleRail = { vm.toggleSidebarRail() },
                                    onToggleWorkbench = toggleWorkbench
                                )
                                Box(Modifier.width(1.dp).fillMaxHeight().background(NostromaColors.Line.copy(alpha = 0.7f)))
                                Box(Modifier.weight(1f).fillMaxHeight()) {
                                    MainContent(
                                        vm = vm,
                                        tab = tab,
                                        isRemote = isRemote,
                                        expanded = true,
                                        onSelectTab = ::selectTab,
                                        onOpenSidebar = null,
                                        onNewChat = newChat,
                                        onToggleWorkbench = toggleWorkbench,
                                        onOpenPair = {
                                            if (vm.paired) showPair = true else vm.switchMode(AppMode.REMOTE)
                                        }
                                    )
                                }
                                if (workbenchOpen && docked) {
                                    val defaultWb = (screenWidth * 0.26f).coerceIn(360.dp, 460.dp)
                                    val maxWb = (screenWidth - navSlotWidth - 300.dp).coerceAtLeast(360.dp)
                                    val wbWidth = if (userWbWidth > 0) userWbWidth.dp.coerceIn(320.dp, maxWb) else defaultWb
                                    Box(
                                        Modifier
                                            .width(8.dp)
                                            .fillMaxHeight()
                                            .pointerInput(screenWidth, navSlotWidth, rail) {
                                                detectHorizontalDragGestures(
                                                    onDragEnd = { vm.saveWorkbenchWidth(userWbWidth) },
                                                    onHorizontalDrag = { _, dragAmount ->
                                                        val current = if (userWbWidth > 0) {
                                                            userWbWidth.toFloat()
                                                        } else {
                                                            defaultWb.value
                                                        }
                                                        val next = (current - dragAmount / density.density)
                                                            .roundToInt()
                                                            .coerceIn(320, maxWb.value.roundToInt())
                                                        userWbWidth = next
                                                    }
                                                )
                                            }
                                    )
                                    Box(Modifier.width(wbWidth).fillMaxHeight()) {
                                        WorkbenchPanel(
                                            vm = vm,
                                            tab = workbenchTab,
                                            docked = true,
                                            onTabChange = { workbenchTab = it },
                                            onClose = { workbenchOpen = false },
                                            modifier = Modifier.fillMaxSize().padding(start = 2.dp)
                                        )
                                        Box(
                                            Modifier
                                                .align(Alignment.CenterStart)
                                                .fillMaxHeight()
                                                .width(2.dp)
                                                .background(NostromaColors.AmberDark)
                                        )
                                    }
                                }
                            }
                        }
                        if (workbenchOpen && !docked) {
                            val drawerWidth = when {
                                foldSplit -> (screenWidth - hingeRight).coerceAtLeast(280.dp)
                                screenWidth < 768.dp -> screenWidth
                                rail -> minOf(560.dp, screenWidth - NavRailWidth)
                                else -> minOf(560.dp, screenWidth - NavWidth).coerceAtLeast(320.dp)
                            }
                            Box(
                                Modifier
                                    .align(Alignment.CenterEnd)
                                    .fillMaxHeight()
                                    .width(drawerWidth)
                            ) {
                                WorkbenchPanel(
                                    vm = vm,
                                    tab = workbenchTab,
                                    docked = false,
                                    onTabChange = { workbenchTab = it },
                                    onClose = { workbenchOpen = false },
                                    modifier = Modifier.fillMaxSize().padding(start = 2.dp)
                                )
                                Box(Modifier.fillMaxHeight().width(2.dp).background(NostromaColors.AmberDark))
                            }
                        }
                    }                } else {
                    // Phone portrait / closed fold: full main screen with a slide-in sidebar drawer.
                    Box(Modifier.fillMaxSize()) {
                        MainContent(
                            vm = vm,
                            tab = tab,
                            isRemote = isRemote,
                            expanded = false,
                            onSelectTab = ::selectTab,
                            onOpenSidebar = { navOpen = true },
                            onNewChat = newChat,
                            onToggleWorkbench = toggleWorkbench,
                            onOpenPair = {
                                if (vm.paired) showPair = true else vm.switchMode(AppMode.REMOTE)
                            }
                        )
                        if (workbenchOpen) {
                            Box(
                                Modifier
                                    .align(Alignment.CenterEnd)
                                    .fillMaxHeight()
                                    .fillMaxWidth()
                            ) {
                                WorkbenchPanel(
                                    vm = vm,
                                    tab = workbenchTab,
                                    docked = false,
                                    onTabChange = { workbenchTab = it },
                                    onClose = { workbenchOpen = false },
                                    modifier = Modifier.fillMaxSize().padding(start = 2.dp)
                                )
                                Box(Modifier.fillMaxHeight().width(2.dp).background(NostromaColors.AmberDark))
                            }
                        }
                    }
                    if (navOpen) {
                        Box(
                            Modifier
                                .fillMaxSize()
                                .background(Color.Black.copy(alpha = 0.32f))
                                .clickable { navOpen = false }
                        )
                        val drawerW = minOf(screenWidth * 0.86f, 304.dp)
                        Box(Modifier.width(drawerW).fillMaxHeight()) {
                            DesktopSidebar(
                                vm = vm,
                                tab = tab,
                                isRemote = isRemote,
                                rail = false,
                                workbenchOpen = workbenchOpen,
                                navWidth = drawerW,
                                onSelect = ::selectTab,
                                onNewChat = newChat,
                                onOpenChat = openChat,
                                onToggleRail = { navOpen = false },
                                onToggleWorkbench = toggleWorkbench,
                                drawer = true
                            )
                        }
                    }
                }
            }
            if (vm.crtEffect) CrtTexture(Modifier.matchParentSize())
        }
    }
}

@Composable
private fun MainContent(
    vm: AppViewModel,
    tab: Int,
    isRemote: Boolean,
    expanded: Boolean,
    onSelectTab: (Int) -> Unit,
    onOpenSidebar: (() -> Unit)?,
    onNewChat: () -> Unit,
    onToggleWorkbench: () -> Unit,
    onOpenPair: () -> Unit
) {
    Box(Modifier.fillMaxSize()) {
        if (!expanded && tab != 0) {
            CompactTopBar(
                title = when (tab) {
                    1 -> stringResource(R.string.tab_models)
                    2 -> stringResource(R.string.tab_engine)
                    3 -> stringResource(R.string.tab_skills)
                    4 -> stringResource(R.string.tab_tasks)
                    5 -> stringResource(R.string.tab_workspaces)
                    6 -> stringResource(R.string.tab_monitor)
                    8 -> stringResource(R.string.tab_remote)
                    else -> stringResource(R.string.tab_settings)
                },
                onMenu = onOpenSidebar
            )
        }
        Column(Modifier.fillMaxSize().padding(top = if (!expanded && tab != 0) ToolbarHeight else 0.dp)) {
            when (tab) {
                0 -> ChatArea(
                    vm = vm,
                    expanded = expanded,
                    onBack = null,
                    onToggleWorkbench = onToggleWorkbench,
                    onOpenSidebar = onOpenSidebar,
                    onOpenModels = { onSelectTab(1) }
                )
                1 -> ModelsScreen(vm = vm, modifier = Modifier.fillMaxSize())
                2, 3, 4, 5 -> if (isRemote) {
                    RemoteTabContent(tab, vm, onBack = if (expanded) null else { { onSelectTab(8) } })
                } else {
                    ModelsScreen(vm = vm, modifier = Modifier.fillMaxSize())
                }
                6 -> if (isRemote) {
                    RemoteTabContent(tab, vm, onBack = if (expanded) null else { { onSelectTab(8) } })
                } else {
                    LocalMonitorScreen(vm = vm)
                }
                8 -> RemoteHubScreen(vm = vm, onOpen = { onSelectTab(it) })
                else -> SettingsScreen(
                    vm = vm,
                    modifier = Modifier.fillMaxSize(),
                    onOpenPair = onOpenPair,
                    onOpenModels = { onSelectTab(1) }
                )
            }
        }
    }
}

@Composable
private fun CompactTopBar(title: String, onMenu: (() -> Unit)?) {
    Surface(color = NostromaColors.Surface, modifier = Modifier.fillMaxWidth().height(ToolbarHeight)) {
        Row(
            Modifier
                .fillMaxSize()
                .padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (onMenu != null) {
                IconButton(onClick = onMenu, modifier = Modifier.size(36.dp)) {
                    PanelToggleIcon(NostromaColors.Icon)
                }
            } else {
                Spacer(Modifier.width(8.dp))
            }
            Text(
                title,
                color = NostromaColors.Ink,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(start = if (onMenu == null) 8.dp else 4.dp)
            )
        }
    }
}

@Composable
private fun DesktopSidebar(
    vm: AppViewModel,
    tab: Int,
    isRemote: Boolean,
    rail: Boolean,
    workbenchOpen: Boolean,
    navWidth: Dp,
    onSelect: (Int) -> Unit,
    onNewChat: () -> Unit,
    onOpenChat: (ChatSummary) -> Unit,
    onToggleRail: () -> Unit,
    onToggleWorkbench: () -> Unit,
    drawer: Boolean = false
) {
    if (rail && !drawer) {
        SidebarRailContent(
            vm = vm,
            tab = tab,
            isRemote = isRemote,
            workbenchOpen = workbenchOpen,
            onSelect = onSelect,
            onNewChat = onNewChat,
            onOpenChat = onOpenChat,
            onToggleRail = onToggleRail,
            onToggleWorkbench = onToggleWorkbench
        )
        return
    }
    var tasksOpen by rememberSaveable { mutableStateOf(true) }
    var bottomMenuOpen by remember { mutableStateOf(false) }
    var searchOpen by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var showArchivedWorkspaces by rememberSaveable { mutableStateOf(false) }
    var showArchivedChats by rememberSaveable { mutableStateOf(false) }
    var collapsedWorkspaces by remember { mutableStateOf<Set<String>>(emptySet()) }
    var renameTarget by remember { mutableStateOf<ChatSummary?>(null) }
    var deleteTarget by remember { mutableStateOf<ChatSummary?>(null) }
    var renameWorkspaceTarget by remember { mutableStateOf<WorkspaceInfo?>(null) }
    var removeWorkspaceTarget by remember { mutableStateOf<WorkspaceInfo?>(null) }
    var addRemoteWorkspaceOpen by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val workspacePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) {
            val ws = vm.addLocalWorkspace(uri, folderName(context, uri))
            if (ws != null) {
                Toast.makeText(context, context.getString(R.string.workspace_added, ws.name), Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(context, context.getString(R.string.add_project_failed), Toast.LENGTH_LONG).show()
            }
        }
    }
    val workspaces = vm.workspaces
    val sortedChats = vm.chats
        .filter { chat ->
            (chat.archived != true || showArchivedChats || query.isNotBlank()) &&
                (query.isBlank() || chat.title.contains(query.trim(), ignoreCase = true))
        }
        .sortedWith(
            compareByDescending<ChatSummary> { it.pinned }
                .thenByDescending { if (it.updatedAt.isBlank()) it.createdAt else it.updatedAt }
        )
    fun chatsFor(ws: WorkspaceInfo): List<ChatSummary> =
        sortedChats.filter { ws.matches(it.workspace) || (ws.path.isEmpty() && it.workspace.isEmpty()) }
    val unmatchedChats = sortedChats.filter { chat ->
        val folder = chat.workspace
        workspaces.none { it.matches(folder) || (it.path.isEmpty() && folder.isEmpty()) }
    }
    val visibleWorkspaces = workspaces.filter { showArchivedWorkspaces || !it.archived }
    val archivedWorkspaces = workspaces.count { it.archived }
    val archivedChats = vm.chats.count { it.archived == true }
    val ready = vm.localLoaded || (isRemote && vm.paired) || vm.messagesForEngine()
    val activeChatId = vm.activeChat?.id
    val sidebarTasks = if (isRemote) {
        vm.remoteTasks.filter { !it.archived }
            .sortedWith(
                compareByDescending<ai.nostroma.android.data.RemoteTask> { it.status == "running" }
                    .thenByDescending { it.lastRunAt ?: "" }
                    .thenBy { it.title.lowercase() }
            )
            .take(6)
    } else {
        emptyList()
    }
    val runningTasks = if (isRemote) vm.remoteTasks.count { !it.archived && it.status == "running" } else 0

    Surface(
        shape = RectangleShape,
        color = NostromaColors.Surface,
        modifier = Modifier.width(navWidth).fillMaxHeight()
    ) {
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().height(NavTopHeight).padding(start = if (rail) 0.dp else 16.dp, end = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (!rail) {
                    NostromaBrand(markSize = 20.dp)
                    Spacer(Modifier.weight(1f))
                } else {
                    Spacer(Modifier.weight(1f))
                }
                IconButton(
                    onClick = onToggleRail,
                    modifier = Modifier.size(36.dp)
                ) {
                    PanelToggleIcon(NostromaColors.InkMuted)
                }
            }
            Column(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Button(
                    onClick = onNewChat,
                    shape = RectangleShape,
                    border = BorderStroke(
                        1.dp,
                        if (NostromaColors.dark) NostromaColors.Amber.copy(alpha = 0.45f) else NostromaColors.Amber
                    ),
                    modifier = Modifier.fillMaxWidth().height(36.dp),
                    contentPadding = PaddingValues(horizontal = 10.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (NostromaColors.dark) Color(0xFF32230B) else NostromaColors.Amber,
                        contentColor = if (NostromaColors.dark) NostromaColors.AmberDark else NostromaColors.OnAmber
                    )
                ) {
                    Icon(Icons.Default.Add, null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(9.dp))
                    Text(stringResource(R.string.new_chat), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }

                Column(Modifier.fillMaxWidth()) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .height(36.dp)
                            .clickable { tasksOpen = !tasksOpen }
                            .padding(start = 10.dp, end = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            stringResource(R.string.tab_tasks),
                            color = NostromaColors.InkMuted,
                            fontSize = 13.sp,
                            modifier = Modifier.weight(1f)
                        )
                        if (runningTasks > 0) {
                            Box(Modifier.size(6.dp).background(NostromaColors.Green))
                            Spacer(Modifier.width(5.dp))
                            Text(
                                "$runningTasks " + stringResource(R.string.status_running),
                                color = NostromaColors.Green,
                                fontSize = 10.sp,
                                maxLines = 1
                            )
                            Spacer(Modifier.width(4.dp))
                        }
                        Icon(
                            Icons.Default.KeyboardArrowDown,
                            null,
                            tint = NostromaColors.InkMuted,
                            modifier = Modifier.size(16.dp).rotate(if (tasksOpen) 0f else -90f)
                        )
                    }
                    if (tasksOpen) {
                        if (sidebarTasks.isNotEmpty()) {
                            Column(Modifier.fillMaxWidth().padding(start = 14.dp, top = 2.dp)) {
                                for (task in sidebarTasks) {
                                    val dot = when {
                                        task.status == "running" -> NostromaColors.Green
                                        task.status == "error" -> NostromaColors.Error
                                        !task.attention.isNullOrBlank() -> NostromaColors.AmberDark
                                        !task.enabled -> NostromaColors.InkMuted
                                        else -> NostromaColors.Amber
                                    }
                                    Row(
                                        Modifier
                                            .fillMaxWidth()
                                            .height(28.dp)
                                            .clickable { onSelect(4) }
                                            .padding(start = 8.dp, end = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Box(Modifier.size(6.dp).background(dot))
                                        Spacer(Modifier.width(7.dp))
                                        Text(
                                            task.title,
                                            color = if (task.status == "running") NostromaColors.Ink else NostromaColors.InkMuted,
                                            fontSize = 12.sp,
                                            fontWeight = if (task.status == "running") FontWeight.SemiBold else FontWeight.Normal,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f)
                                        )
                                    }
                                }
                            }
                        } else {
                            Text(
                                stringResource(R.string.sidebar_tasks_empty),
                                color = NostromaColors.InkMuted,
                                fontSize = 12.sp,
                                modifier = Modifier.padding(start = 22.dp, top = 2.dp, bottom = 2.dp)
                            )
                        }
                    }
                }

                Column(Modifier.fillMaxWidth()) {
                    Row(
                        Modifier.fillMaxWidth().height(36.dp).padding(start = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (searchOpen) {
                            Row(
                                Modifier
                                    .weight(1f)
                                    .fillMaxHeight()
                                    .background(NostromaColors.Surface, RectangleShape)
                                    .padding(horizontal = 4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(Icons.Default.Search, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                BasicTextField(
                                    value = query,
                                    onValueChange = { query = it },
                                    singleLine = true,
                                    textStyle = TextStyle(color = NostromaColors.Ink, fontSize = 12.sp, fontFamily = NostromaMono),
                                    cursorBrush = androidx.compose.ui.graphics.SolidColor(NostromaColors.Amber),
                                    decorationBox = { inner ->
                                        Box {
                                            if (query.isEmpty()) {
                                                Text(
                                                    stringResource(R.string.search_chats),
                                                    color = NostromaColors.InkMuted,
                                                    fontSize = 12.sp,
                                                    maxLines = 1
                                                )
                                            }
                                            inner()
                                        }
                                    },
                                    modifier = Modifier.weight(1f)
                                )
                                IconButton(
                                    onClick = {
                                        query = ""
                                        searchOpen = false
                                    },
                                    modifier = Modifier.size(28.dp)
                                ) {
                                    Icon(Icons.Default.Close, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(14.dp))
                                }
                            }
                        } else {
                            Text(
                                stringResource(R.string.tab_workspaces),
                                color = NostromaColors.InkMuted,
                                fontSize = 13.sp,
                                modifier = Modifier.weight(1f)
                            )
                            IconButton(onClick = { searchOpen = true }, modifier = Modifier.size(28.dp)) {
                                Icon(Icons.Default.Search, stringResource(R.string.search_chats), tint = NostromaColors.InkMuted, modifier = Modifier.size(16.dp))
                            }
                            IconButton(
                                onClick = {
                                    if (isRemote) addRemoteWorkspaceOpen = true else workspacePicker.launch(null)
                                },
                                modifier = Modifier.size(28.dp)
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    FolderIcon(17.dp, NostromaColors.InkMuted)
                                    Box(
                                        Modifier
                                            .align(Alignment.BottomEnd)
                                            .size(8.dp)
                                            .background(NostromaColors.Surface)
                                    ) {
                                        Icon(Icons.Default.Add, stringResource(R.string.add_workspace_folder), tint = NostromaColors.InkMuted, modifier = Modifier.size(9.dp))
                                    }
                                }
                            }
                        }
                    }
                    if (visibleWorkspaces.isEmpty() && unmatchedChats.isEmpty()) {
                        Text(
                            stringResource(if (query.isNotBlank()) R.string.no_results else R.string.no_workspaces),
                            color = NostromaColors.InkMuted,
                            fontSize = 12.sp,
                            modifier = Modifier.padding(start = 10.dp, top = 6.dp, bottom = 6.dp)
                        )
                    }
                    for (ws in visibleWorkspaces) {
                        key(ws.id) {
                            val expanded = !collapsedWorkspaces.contains(ws.id) || query.isNotBlank()
                            SidebarWorkspaceRow(
                                ws = ws,
                                active = vm.activeWorkspaceId == ws.id,
                                expanded = expanded,
                                onToggle = {
                                    vm.selectWorkspace(ws.id)
                                    collapsedWorkspaces = if (expanded) collapsedWorkspaces + ws.id else collapsedWorkspaces - ws.id
                                },
                                onNewChatHere = {
                                    vm.selectWorkspace(ws.id)
                                    onNewChat()
                                },
                                onRename = { renameWorkspaceTarget = ws },
                                onToggleArchive = { vm.toggleWorkspaceArchive(ws) },
                                onRemove = { removeWorkspaceTarget = ws }
                            )
                            if (expanded) {
                                val rows = chatsFor(ws)
                                if (rows.isEmpty()) {
                                    Text(
                                        if (query.isNotBlank()) stringResource(R.string.no_results) else stringResource(R.string.sidebar_workspaces_empty),
                                        color = NostromaColors.InkMuted,
                                        fontSize = 12.sp,
                                        modifier = Modifier.padding(start = 22.dp, top = 2.dp, bottom = 8.dp)
                                    )
                                } else {
                                    Column(
                                        Modifier.fillMaxWidth().padding(start = 22.dp, top = 2.dp, bottom = 2.dp),
                                        verticalArrangement = Arrangement.spacedBy(3.dp)
                                    ) {
                                        for (chat in rows) {
                                            key(chat.id) {
                                                SidebarChatRow(
                                                    chat = chat,
                                                    selected = chat.id == activeChatId && tab == 0,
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
                            }
                        }
                    }
                    if (unmatchedChats.isNotEmpty()) {
                        val expanded = !collapsedWorkspaces.contains("__none__") || query.isNotBlank()
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .height(34.dp)
                                .clickable {
                                    collapsedWorkspaces = if (expanded) collapsedWorkspaces + "__none__" else collapsedWorkspaces - "__none__"
                                }
                                .padding(horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                Icons.Default.KeyboardArrowDown,
                                null,
                                tint = NostromaColors.InkMuted,
                                modifier = Modifier.size(16.dp).rotate(if (expanded) 0f else -90f)
                            )
                            Spacer(Modifier.width(2.dp))
                            FolderIcon(17.dp, NostromaColors.InkSoft)
                            Spacer(Modifier.width(7.dp))
                            Text(
                                stringResource(R.string.no_project),
                                color = NostromaColors.InkSoft,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                        }
                        if (expanded) {
                            Column(
                                Modifier.fillMaxWidth().padding(start = 22.dp, top = 2.dp, bottom = 2.dp),
                                verticalArrangement = Arrangement.spacedBy(3.dp)
                            ) {
                                for (chat in unmatchedChats) {
                                    key(chat.id) {
                                        SidebarChatRow(
                                            chat = chat,
                                            selected = chat.id == activeChatId && tab == 0,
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
                    }
                    if (archivedWorkspaces > 0) {
                        TextButton(
                            onClick = { showArchivedWorkspaces = !showArchivedWorkspaces },
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Text(
                                if (showArchivedWorkspaces) stringResource(R.string.hide_archived_workspaces)
                                else stringResource(R.string.show_archived_workspaces, archivedWorkspaces),
                                color = NostromaColors.InkMuted,
                                fontSize = 11.sp
                            )
                        }
                    }
                    if (archivedChats > 0) {
                        TextButton(
                            onClick = { showArchivedChats = !showArchivedChats },
                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp)
                        ) {
                            Text(
                                if (showArchivedChats) stringResource(R.string.hide_archived_chats)
                                else stringResource(R.string.show_archived_chats_count, archivedChats),
                                color = NostromaColors.InkMuted,
                                fontSize = 11.sp
                            )
                        }
                    }
                }
            }

            val menuActiveLabel = when {
                workbenchOpen -> stringResource(R.string.workbench)
                tab == 6 -> stringResource(R.string.tab_monitor)
                tab == 1 -> stringResource(R.string.tab_models)
                isRemote && tab == 2 -> stringResource(R.string.tab_engine)
                isRemote && tab == 3 -> stringResource(R.string.tab_skills)
                isRemote && tab == 4 -> stringResource(R.string.tab_tasks)
                isRemote && tab == 5 -> stringResource(R.string.tab_workspaces)
                tab == 7 -> stringResource(R.string.tab_settings)
                else -> null
            }
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(NostromaColors.Surface)
                    .padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                HorizontalDivider(color = NostromaColors.LineSoft)
                EngineChip(vm = vm, isRemote = isRemote, ready = ready, onClick = { onSelect(1) })
                Box(Modifier.fillMaxWidth()) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .height(34.dp)
                            .clickable { bottomMenuOpen = true }
                            .padding(horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            Icons.Default.MoreVert,
                            null,
                            tint = NostromaColors.InkMuted,
                            modifier = Modifier.size(17.dp)
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            stringResource(R.string.sidebar_tools),
                            color = NostromaColors.InkSoft,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.weight(1f)
                        )
                        if (menuActiveLabel != null) {
                            Box(Modifier.size(5.dp).background(NostromaColors.Amber))
                            Spacer(Modifier.width(6.dp))
                            Text(
                                menuActiveLabel,
                                color = NostromaColors.AmberDark,
                                fontSize = 10.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.widthIn(max = 96.dp)
                            )
                        }
                        Spacer(Modifier.width(4.dp))
                        Icon(
                            Icons.Default.KeyboardArrowDown,
                            stringResource(R.string.sidebar_tools),
                            tint = NostromaColors.InkMuted,
                            modifier = Modifier.size(16.dp).rotate(180f)
                        )
                    }
                    DropdownMenu(
                        expanded = bottomMenuOpen,
                        onDismissRequest = { bottomMenuOpen = false },
                        modifier = Modifier.widthIn(min = 236.dp, max = 300.dp)
                    ) {
                        SidebarMenuItem(
                            icon = Icons.Default.Info,
                            label = stringResource(R.string.tab_monitor),
                            selected = tab == 6,
                            onClick = {
                                bottomMenuOpen = false
                                onSelect(6)
                            }
                        )
                        SidebarMenuItem(
                            icon = Icons.Default.Face,
                            label = stringResource(R.string.tab_models),
                            selected = tab == 1,
                            onClick = {
                                bottomMenuOpen = false
                                onSelect(1)
                            }
                        )
                        if (isRemote) {
                            HorizontalDivider(color = NostromaColors.LineSoft)
                            SidebarMenuItem(
                                icon = Icons.Default.Build,
                                label = stringResource(R.string.tab_engine),
                                selected = tab == 2,
                                onClick = {
                                    bottomMenuOpen = false
                                    onSelect(2)
                                }
                            )
                            SidebarMenuItem(
                                icon = Icons.Default.Star,
                                label = stringResource(R.string.tab_skills),
                                selected = tab == 3,
                                onClick = {
                                    bottomMenuOpen = false
                                    onSelect(3)
                                }
                            )
                            SidebarMenuItem(
                                icon = Icons.Default.DateRange,
                                label = stringResource(R.string.tab_tasks),
                                selected = tab == 4,
                                onClick = {
                                    bottomMenuOpen = false
                                    onSelect(4)
                                }
                            )
                            SidebarMenuItem(
                                icon = Icons.Default.List,
                                label = stringResource(R.string.tab_workspaces),
                                selected = tab == 5,
                                onClick = {
                                    bottomMenuOpen = false
                                    onSelect(5)
                                }
                            )
                        }
                        HorizontalDivider(color = NostromaColors.LineSoft)
                        SidebarMenuItem(
                            customIcon = { tint -> LayersIcon(19.dp, tint) },
                            label = stringResource(R.string.workbench),
                            selected = workbenchOpen,
                            onClick = {
                                bottomMenuOpen = false
                                onToggleWorkbench()
                            }
                        )
                        SidebarMenuItem(
                            icon = Icons.Default.Settings,
                            label = stringResource(R.string.tab_settings),
                            selected = tab == 7,
                            onClick = {
                                bottomMenuOpen = false
                                onSelect(7)
                            }
                        )
                        SidebarMenuItem(
                            icon = Icons.Default.Face,
                            label = if (isRemote) vm.desktopName else stringResource(R.string.this_phone),
                            selected = false,
                            onClick = {
                                bottomMenuOpen = false
                                onSelect(7)
                            }
                        )
                    }
                }
            }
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
    renameWorkspaceTarget?.let { target ->
        var text by remember(target.id) { mutableStateOf(target.name) }
        var dialogError by remember(target.id) { mutableStateOf<String?>(null) }
        AlertDialog(
            shape = RectangleShape,
            onDismissRequest = { renameWorkspaceTarget = null },
            title = { Text(stringResource(R.string.rename_workspace)) },
            text = {
                Column {
                    OutlinedTextField(
                        value = text,
                        onValueChange = { text = it },
                        label = { Text(stringResource(R.string.workspace_name)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    dialogError?.let { message ->
                        Spacer(Modifier.height(8.dp))
                        Text(message, color = NostromaColors.Error, fontSize = 12.sp)
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.renameWorkspace(target, text) { err ->
                            if (err == null) renameWorkspaceTarget = null else dialogError = err
                        }
                    },
                    enabled = text.isNotBlank()
                ) { Text(stringResource(R.string.save)) }
            },
            dismissButton = {
                TextButton(onClick = { renameWorkspaceTarget = null }) { Text(stringResource(R.string.cancel)) }
            }
        )
    }
    removeWorkspaceTarget?.let { target ->
        AlertDialog(
            shape = RectangleShape,
            onDismissRequest = { removeWorkspaceTarget = null },
            title = { Text(stringResource(R.string.remove_workspace_title)) },
            text = { Text(stringResource(R.string.remove_workspace_body)) },
            confirmButton = {
                TextButton(onClick = {
                    vm.removeWorkspace(target)
                    removeWorkspaceTarget = null
                }) { Text(stringResource(R.string.remove_workspace), color = NostromaColors.Error) }
            },
            dismissButton = {
                TextButton(onClick = { removeWorkspaceTarget = null }) { Text(stringResource(R.string.cancel)) }
            }
        )
    }
    if (addRemoteWorkspaceOpen) {
        var path by remember { mutableStateOf("") }
        var dialogError by remember { mutableStateOf<String?>(null) }
        var working by remember { mutableStateOf(false) }
        AlertDialog(
            shape = RectangleShape,
            onDismissRequest = { if (!working) addRemoteWorkspaceOpen = false },
            title = { Text(stringResource(R.string.add_workspace_title)) },
            text = {
                Column {
                    Text(
                        stringResource(R.string.add_workspace_hint),
                        color = NostromaColors.InkMuted,
                        fontSize = 12.sp,
                        lineHeight = 17.sp
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = path,
                        onValueChange = { path = it },
                        label = { Text(stringResource(R.string.add_workspace_path)) },
                        singleLine = true,
                        enabled = !working,
                        modifier = Modifier.fillMaxWidth()
                    )
                    dialogError?.let { message ->
                        Spacer(Modifier.height(8.dp))
                        Text(message, color = NostromaColors.Error, fontSize = 12.sp)
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        working = true
                        dialogError = null
                        vm.addRemoteWorkspace(path) { err ->
                            working = false
                            if (err == null) addRemoteWorkspaceOpen = false else dialogError = err
                        }
                    },
                    enabled = path.isNotBlank() && !working
                ) { Text(stringResource(R.string.save)) }
            },
            dismissButton = {
                TextButton(onClick = { if (!working) addRemoteWorkspaceOpen = false }, enabled = !working) {
                    Text(stringResource(R.string.cancel))
                }
            }
        )
    }
}

@Composable
private fun SidebarWorkspaceRow(
    ws: WorkspaceInfo,
    active: Boolean,
    expanded: Boolean,
    onToggle: () -> Unit,
    onNewChatHere: () -> Unit,
    onRename: () -> Unit,
    onToggleArchive: () -> Unit,
    onRemove: (() -> Unit)?
) {
    var menu by remember { mutableStateOf(false) }
    val wsColor = remember(ws.color) {
        try {
            if (!ws.color.isNullOrBlank()) Color(android.graphics.Color.parseColor(ws.color)) else null
        } catch (_: Exception) {
            null
        }
    }
    Row(
        Modifier
            .fillMaxWidth()
            .height(34.dp)
            .background(
                if (active) NostromaColors.Amber.copy(alpha = 0.08f) else Color.Transparent,
                RectangleShape
            )
            .clickable(onClick = onToggle)
            .padding(start = 4.dp, end = 0.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            Icons.Default.KeyboardArrowDown,
            null,
            tint = NostromaColors.InkMuted,
            modifier = Modifier.size(16.dp).rotate(if (expanded) 0f else -90f)
        )
        Spacer(Modifier.width(2.dp))
        if (wsColor != null) {
            Box(Modifier.size(10.dp).background(wsColor, RectangleShape))
            Spacer(Modifier.width(6.dp))
        } else {
            FolderIcon(17.dp, if (active || expanded) NostromaColors.AmberDark else NostromaColors.InkSoft)
            Spacer(Modifier.width(7.dp))
        }
        Text(
            ws.name,
            color = NostromaColors.Ink,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        if (ws.archived) {
            Text(
                stringResource(R.string.status_archived),
                color = NostromaColors.InkMuted,
                fontSize = 9.sp,
                maxLines = 1,
                modifier = Modifier.padding(start = 4.dp)
            )
        }
        Box {
            IconButton(onClick = { menu = true }, modifier = Modifier.size(26.dp)) {
                Icon(
                    Icons.Default.MoreVert,
                    stringResource(R.string.more),
                    tint = NostromaColors.InkMuted,
                    modifier = Modifier.size(15.dp)
                )
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(stringResource(R.string.new_chat_here), color = NostromaColors.Ink, fontSize = 13.sp)
                            Text(stringResource(R.string.new_chat_here_hint), color = NostromaColors.InkMuted, fontSize = 10.sp)
                        }
                    },
                    onClick = {
                        menu = false
                        onNewChatHere()
                    }
                )
                DropdownMenuItem(text = { Text(stringResource(R.string.rename)) }, onClick = {
                    menu = false
                    onRename()
                })
                DropdownMenuItem(
                    text = { Text(stringResource(if (ws.archived) R.string.unarchive else R.string.archive)) },
                    onClick = {
                        menu = false
                        onToggleArchive()
                    }
                )
                if (onRemove != null) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.remove_workspace), color = NostromaColors.Error) },
                        onClick = {
                            menu = false
                            onRemove()
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun SidebarChatRow(
    chat: ChatSummary,
    selected: Boolean,
    onClick: () -> Unit,
    onRename: () -> Unit,
    onTogglePin: () -> Unit,
    onToggleArchive: () -> Unit,
    onDelete: () -> Unit
) {
    var menu by remember { mutableStateOf(false) }
    val stamp = (if (chat.updatedAt.isBlank()) chat.createdAt else chat.updatedAt)
        .replace("T", " ")
        .take(16)
        .let { if (it.length >= 16) it.substring(5, 16) else it }
    Row(
        Modifier
            .fillMaxWidth()
            .height(32.dp)
            .background(
                if (selected) NostromaColors.Amber.copy(alpha = 0.12f) else Color.Transparent,
                RectangleShape
            )
            .then(
                if (selected) Modifier.border(1.dp, NostromaColors.Amber.copy(alpha = 0.22f), RectangleShape) else Modifier
            )
            .clickable(onClick = onClick),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Row(
            Modifier.weight(1f).padding(start = 8.dp, end = 2.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (chat.pinned) {
                Box(Modifier.size(5.dp).background(NostromaColors.Amber))
                Spacer(Modifier.width(6.dp))
            }
            Text(
                chat.title,
                color = if (chat.archived) NostromaColors.InkMuted else if (selected) NostromaColors.Ink else NostromaColors.InkSoft,
                fontSize = 12.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (stamp.isNotBlank()) {
                Spacer(Modifier.width(4.dp))
                Text(
                    stamp,
                    color = NostromaColors.InkMuted,
                    fontSize = 9.sp,
                    maxLines = 1
                )
            }
        }
        Box {
            IconButton(onClick = { menu = true }, modifier = Modifier.size(24.dp)) {
                Icon(
                    Icons.Default.MoreVert,
                    stringResource(R.string.chat_actions),
                    tint = NostromaColors.InkMuted,
                    modifier = Modifier.size(14.dp)
                )
            }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(text = { Text(stringResource(R.string.rename)) }, onClick = {
                    menu = false
                    onRename()
                })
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
                DropdownMenuItem(
                    text = { Text(stringResource(R.string.delete), color = NostromaColors.Error) },
                    onClick = {
                        menu = false
                        onDelete()
                    }
                )
            }
        }
    }
}

@Composable
private fun SidebarRailContent(
    vm: AppViewModel,
    tab: Int,
    isRemote: Boolean,
    workbenchOpen: Boolean,
    onSelect: (Int) -> Unit,
    onNewChat: () -> Unit,
    onOpenChat: (ChatSummary) -> Unit,
    onToggleRail: () -> Unit,
    onToggleWorkbench: () -> Unit
) {
    val recent = remember(vm.chats) {
        vm.chats.filter { it.archived != true }
            .sortedWith(
                compareByDescending<ChatSummary> { it.pinned }
                    .thenByDescending { if (it.updatedAt.isBlank()) it.createdAt else it.updatedAt }
            )
            .take(8)
    }
    val ready = vm.localLoaded || (isRemote && vm.paired) || vm.messagesForEngine()
    Surface(
        shape = RectangleShape,
        color = NostromaColors.Surface,
        modifier = Modifier.width(NavRailWidth).fillMaxHeight()
    ) {
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(
                Modifier.fillMaxWidth().height(NavTopHeight),
                horizontalArrangement = Arrangement.Center,
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(onClick = onToggleRail, modifier = Modifier.size(40.dp)) {
                    PanelToggleIcon(NostromaColors.InkMuted)
                }
            }
            Column(
                Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                RailPrimaryItem(Icons.Default.Add, stringResource(R.string.new_chat), onNewChat)
                Spacer(Modifier.height(2.dp))
                for (chat in recent) {
                    val selected = chat.id == vm.activeChat?.id && tab == 0
                    Box(
                        Modifier
                            .size(40.dp)
                            .background(if (selected) NostromaColors.Amber.copy(alpha = 0.14f) else Color.Transparent, RectangleShape)
                            .clickable { onOpenChat(chat) },
                        contentAlignment = Alignment.Center
                    ) {
                        if (selected) {
                            Box(Modifier.align(Alignment.CenterStart).width(2.dp).fillMaxHeight().background(NostromaColors.Amber))
                        }
                        BubbleIcon(19.dp, if (selected) NostromaColors.AmberDark else NostromaColors.InkMuted)
                    }
                }
            }
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                HorizontalDivider(color = NostromaColors.LineSoft)
                RailItem(Icons.Default.Info, stringResource(R.string.tab_monitor), tab == 6) { onSelect(6) }
                RailItem(Icons.Default.Face, stringResource(R.string.tab_models), tab == 1) { onSelect(1) }
                RailItem(Icons.Default.Settings, stringResource(R.string.tab_settings), tab == 7) { onSelect(7) }
                Box(
                    Modifier.size(40.dp).clickable(onClick = onToggleWorkbench),
                    contentAlignment = Alignment.Center
                ) {
                    LayersIcon(20.dp, if (workbenchOpen) NostromaColors.AmberDark else NostromaColors.InkMuted)
                }
                RailEngineDot(vm = vm, isRemote = isRemote, ready = ready) { onSelect(1) }
            }
        }
    }
}

@Composable
private fun RailPrimaryItem(icon: ImageVector, label: String, onClick: () -> Unit) {
    Box(
        Modifier
            .size(40.dp)
            .background(if (NostromaColors.dark) Color(0xFF32230B) else NostromaColors.Amber, RectangleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(
            icon,
            label,
            tint = if (NostromaColors.dark) NostromaColors.AmberDark else NostromaColors.OnAmber,
            modifier = Modifier.size(19.dp)
        )
    }
}

@Composable
private fun RailItem(icon: ImageVector, label: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .size(40.dp)
            .background(if (selected) NostromaColors.Amber.copy(alpha = 0.14f) else Color.Transparent, RectangleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        if (selected) {
            Box(Modifier.align(Alignment.CenterStart).width(2.dp).fillMaxHeight().background(NostromaColors.Amber))
        }
        Icon(
            icon,
            contentDescription = label,
            tint = if (selected) NostromaColors.AmberDark else NostromaColors.InkMuted,
            modifier = Modifier.size(20.dp)
        )
    }
}

@Composable
private fun RailEngineDot(vm: AppViewModel, isRemote: Boolean, ready: Boolean, onClick: () -> Unit) {
    val busy = vm.generating || vm.modelLoading || vm.remoteLoading
    val dot = when {
        busy -> NostromaColors.Info
        ready -> NostromaColors.Green
        else -> NostromaColors.InkMuted
    }
    Box(
        Modifier.size(40.dp).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Box(Modifier.size(10.dp).background(dot))
    }
}

@Composable
private fun SidebarMenuItem(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    icon: ImageVector? = null,
    customIcon: (@Composable (Color) -> Unit)? = null
) {
    DropdownMenuItem(
        text = {
            Text(
                label,
                color = if (selected) NostromaColors.Ink else NostromaColors.InkSoft,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        },
        leadingIcon = {
            val tint = if (selected) NostromaColors.AmberDark else NostromaColors.Icon
            if (customIcon != null) {
                customIcon(tint)
            } else if (icon != null) {
                Icon(icon, null, tint = tint, modifier = Modifier.size(18.dp))
            }
        },
        trailingIcon = if (selected) {
            { Text("✓", color = NostromaColors.Amber, fontSize = 12.sp) }
        } else null,
        onClick = onClick
    )
}

@Composable
private fun EngineChip(vm: AppViewModel, isRemote: Boolean, ready: Boolean, onClick: () -> Unit) {
    val busy = vm.generating || vm.modelLoading || vm.remoteLoading
    val dot = when {
        busy -> NostromaColors.Info
        ready -> NostromaColors.Green
        else -> NostromaColors.InkMuted
    }
    val localSelected = vm.mode == AppMode.LOCAL && vm.selectedLocalModel.isNotBlank()
    val title = when {
        vm.modelLoading -> stringResource(R.string.loading_model)
        vm.generating -> stringResource(R.string.thinking)
        isRemote && vm.mode == AppMode.REMOTE -> vm.desktopName
        vm.localLoaded -> stringResource(R.string.status_loaded)
        localSelected -> stringResource(R.string.selected_not_loaded)
        else -> stringResource(R.string.no_model_loaded)
    }
    val sub = if (vm.mode == AppMode.REMOTE) {
        vm.remoteModels.firstOrNull { it.id == vm.selectedRemoteModel }?.name
            ?: stringResource(R.string.mode_remote)
    } else {
        val model = vm.localModelName(vm.selectedLocalModel) ?: stringResource(R.string.no_model)
        vm.localBackend + " · " + model
    }
    Surface(
        shape = RectangleShape,
        color = NostromaColors.Ink.copy(alpha = 0.04f),
        border = BorderStroke(1.dp, NostromaColors.Line),
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick)
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) {
                BrandMark(16.dp)
                Box(
                    Modifier
                        .align(Alignment.BottomEnd)
                        .size(6.dp)
                        .background(dot)
                )
            }
            Spacer(Modifier.width(10.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    title,
                    color = NostromaColors.Ink,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (sub.isNotBlank()) {
                    Text(
                        sub,
                        color = NostromaColors.InkMuted,
                        fontSize = 10.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
private fun PanelToggleIcon(tint: Color = NostromaColors.InkMuted) {
    Box(Modifier.size(18.dp).border(1.5.dp, tint, RectangleShape)) {
        Box(Modifier.fillMaxHeight().width(5.dp).background(tint))
    }
}

@Composable
private fun BrandMark(size: Dp) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val bar = w * 0.24f
        val barColor = NostromaColors.Ink
        drawRect(barColor, Offset(0f, 0f), androidx.compose.ui.geometry.Size(bar, h))
        drawRect(barColor, Offset(w - bar, 0f), androidx.compose.ui.geometry.Size(bar, h))
        val path = Path().apply {
            moveTo(w * 0.25f, 0f)
            lineTo(w * 0.47f, 0f)
            lineTo(w * 0.80f, h)
            lineTo(w * 0.58f, h)
            close()
        }
        drawPath(path, NostromaColors.Amber)
    }
}

@Composable
private fun FolderIcon(size: Dp, tint: Color) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val path = Path().apply {
            moveTo(w * 0.08f, h * 0.24f)
            lineTo(w * 0.38f, h * 0.24f)
            lineTo(w * 0.48f, h * 0.36f)
            lineTo(w * 0.92f, h * 0.36f)
            lineTo(w * 0.92f, h * 0.84f)
            lineTo(w * 0.08f, h * 0.84f)
            close()
        }
        drawPath(path, tint, style = Stroke(width = w * 0.075f))
    }
}

@Composable
private fun LayersIcon(size: Dp, tint: Color) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = w * 0.085f
        for (i in 0..2) {
            val y = h * (0.26f + i * 0.24f)
            val path = Path().apply {
                moveTo(w * 0.12f, y)
                lineTo(w * 0.5f, y - h * 0.14f)
                lineTo(w * 0.88f, y)
                lineTo(w * 0.5f, y + h * 0.14f)
                close()
            }
            drawPath(path, tint, style = Stroke(width = stroke, join = androidx.compose.ui.graphics.StrokeJoin.Miter))
        }
    }
}

@Composable
private fun BubbleIcon(size: Dp, tint: Color) {
    Canvas(Modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val stroke = w * 0.08f
        val path = Path().apply {
            moveTo(w * 0.14f, h * 0.16f)
            lineTo(w * 0.86f, h * 0.16f)
            lineTo(w * 0.86f, h * 0.68f)
            lineTo(w * 0.46f, h * 0.68f)
            lineTo(w * 0.24f, h * 0.88f)
            lineTo(w * 0.24f, h * 0.68f)
            lineTo(w * 0.14f, h * 0.68f)
            close()
        }
        drawPath(path, tint, style = Stroke(width = stroke))
    }
}

@Composable
private fun rememberFoldingFeature(): FoldingFeature? {
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() } ?: return null
    val layoutInfo by WindowInfoTracker.getOrCreate(context)
        .windowLayoutInfo(activity)
        .collectAsState(initial = WindowLayoutInfo(emptyList()))
    return layoutInfo.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull()
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

private fun AppViewModel.messagesForEngine(): Boolean = generating || modelLoading || remoteLoading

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

    Column(Modifier.fillMaxSize()) {
        ScreenHeader(title = stringResource(R.string.pair_title), subtitle = stringResource(R.string.mode_remote))
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier
                    .widthIn(max = 520.dp)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp)
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    NostromaBrand(markSize = 28.dp, modifier = Modifier.weight(1f))
                    if (canClose) {
                        IconButton(onClick = onClose) {
                            Icon(Icons.Default.Close, stringResource(R.string.close))
                        }
                    }
                }
                Spacer(Modifier.height(18.dp))
                NostromaCard {
                    Column(Modifier.padding(18.dp)) {
                        Text(
                            stringResource(R.string.pair_title),
                            style = MaterialTheme.typography.titleLarge,
                            color = NostromaColors.Ink
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            stringResource(R.string.pair_lead),
                            color = NostromaColors.InkMuted,
                            fontSize = 13.sp,
                            lineHeight = 19.sp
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
                            shape = RectangleShape,
                            modifier = Modifier.fillMaxWidth().height(46.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = NostromaColors.Amber,
                                contentColor = NostromaColors.OnAmber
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
                            fontSize = 12.sp
                        )
                        Spacer(Modifier.height(14.dp))
                        OutlinedTextField(
                            value = address,
                            onValueChange = { address = it },
                            label = { Text(stringResource(R.string.desktop_address)) },
                            placeholder = { Text("http://192.168.1.20:8793") },
                            singleLine = true,
                            enabled = !working,
                            shape = RectangleShape,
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
                            shape = RectangleShape,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                            modifier = Modifier.fillMaxWidth()
                        )
                        Spacer(Modifier.height(14.dp))
                        Button(
                            onClick = { doPair(address, code) },
                            enabled = !working,
                            shape = RectangleShape,
                            modifier = Modifier.fillMaxWidth().height(44.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = NostromaColors.Ink,
                                contentColor = NostromaColors.Paper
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
                            Text(message, color = NostromaColors.Error, fontSize = 13.sp)
                        }
                        Spacer(Modifier.height(10.dp))
                        OutlinedButton(
                            onClick = {
                                vm.switchMode(AppMode.LOCAL)
                                onClose()
                            },
                            enabled = !working,
                            shape = RectangleShape,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(stringResource(R.string.use_local_instead))
                        }
                    }
                }
            }
        }
    }
}

private fun AppViewModel.getStringPlain(id: Int): String {
    return getApplication<android.app.Application>().getString(id)
}
