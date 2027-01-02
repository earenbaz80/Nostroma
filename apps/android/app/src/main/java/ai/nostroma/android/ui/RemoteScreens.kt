package ai.nostroma.android.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.nostroma.android.AppMode
import ai.nostroma.android.AppViewModel
import ai.nostroma.android.R
import ai.nostroma.android.data.DeviceInfo
import ai.nostroma.android.data.formatBytes
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import java.util.Locale

@Composable
private fun RemoteFrame(
    title: String,
    vm: AppViewModel,
    onRefresh: (() -> Unit)?,
    onBack: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    Column(Modifier.fillMaxSize()) {
        Surface(color = NostromaColors.Surface) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (onBack != null) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.Default.ArrowBack, stringResource(R.string.back), tint = NostromaColors.Ink)
                    }
                } else {
                    Spacer(Modifier.width(12.dp))
                }
                Text(
                    title.uppercase(),
                    modifier = Modifier.weight(1f),
                    fontFamily = NostromaDisplay,
                    color = NostromaColors.Ink,
                    fontSize = 26.sp,
                    lineHeight = 28.sp,
                    letterSpacing = 1.2.sp
                )
                if (onRefresh != null) {
                    IconButton(onClick = onRefresh, enabled = !vm.remoteLoading) {
                        Icon(Icons.Default.Refresh, stringResource(R.string.refresh))
                    }
                }
            }
        }
        HorizontalDivider(color = NostromaColors.Line)
        if (vm.remoteLoading) {
            LinearProgressIndicator(
                Modifier.fillMaxWidth(),
                color = NostromaColors.Amber,
                trackColor = NostromaColors.PaperDark
            )
        }
        vm.remoteError?.let { message ->
            Surface(color = NostromaColors.ErrorTint) {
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
                    IconButton(onClick = { vm.clearRemoteError() }) {
                        Icon(Icons.Default.Close, null, tint = NostromaColors.Error)
                    }
                }
            }
        }
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content
        )
    }
}

@Composable
internal fun InfoCard(title: String? = null, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    NostromaCard(modifier = modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            if (title != null) {
                Text(
                    title,
                    color = NostromaColors.Ink,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 13.sp
                )
                Spacer(Modifier.height(8.dp))
            }
            content()
        }
    }
}

@Composable
internal fun KeyValueRow(label: String, value: String) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 3.dp),
        verticalAlignment = Alignment.Top
    ) {
        Text(
            label,
            color = NostromaColors.InkMuted,
            fontSize = 13.sp,
            modifier = Modifier.weight(1f)
        )
        Spacer(Modifier.width(12.dp))
        Text(
            value,
            color = NostromaColors.Ink,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.weight(1.4f),
            textAlign = androidx.compose.ui.text.style.TextAlign.End
        )
    }
}

@Composable
internal fun ProgressRow(label: String, fraction: Double?, valueText: String) {
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, color = NostromaColors.InkMuted, fontSize = 13.sp, modifier = Modifier.weight(1f))
            Text(valueText, color = NostromaColors.Ink, fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
        Spacer(Modifier.height(4.dp))
        LinearProgressIndicator(
            progress = { ((fraction ?: 0.0) / 100.0).coerceIn(0.0, 1.0).toFloat() },
            modifier = Modifier.fillMaxWidth(),
            color = NostromaColors.Amber
        )
    }
}

@Composable
private fun Pill(text: String, color: Color = NostromaColors.AmberDark) {
    NostromaBadge(text, color)
}

private fun fmt1(value: Double?): String = value?.let { String.format(Locale.US, "%.1f", it) } ?: "–"

private fun fmtGb(value: Double?): String = value?.let { String.format(Locale.US, "%.1f GB", it) } ?: "–"

private fun fmtStamp(iso: String?): String = iso?.replace("T", " ")?.take(16) ?: "–"

private fun fmtUptime(seconds: Int): String {
    if (seconds <= 0) return "–"
    val hours = seconds / 3600
    val minutes = (seconds % 3600) / 60
    return if (hours > 0) "${hours}h ${minutes}m" else "${minutes}m"
}

private fun fmtSchedule(frequency: String, at: String, timeZone: String): String {
    if (frequency.isBlank()) return "–"
    return if (at.isNotBlank()) "$frequency · $at${
        if (timeZone.isNotBlank()) " · $timeZone" else ""
    }" else frequency
}

@Composable
fun RemoteEngineScreen(vm: AppViewModel, onBack: (() -> Unit)? = null) {
    LaunchedEffect(Unit) { if (vm.remoteEngine == null) vm.refreshRemoteEngine() }
    RemoteFrame(
        title = stringResource(R.string.tab_engine),
        vm = vm,
        onRefresh = { vm.refreshRemoteEngine() },
        onBack = onBack
    ) {
        val engine = vm.remoteEngine
        if (engine == null) {
            Text(stringResource(R.string.remote_no_data), color = NostromaColors.InkMuted, fontSize = 14.sp)
        } else {
            InfoCard(title = engine.desktopName + if (engine.version.isNotBlank()) " · Nostroma ${engine.version}" else "") {
                KeyValueRow(
                    stringResource(R.string.server_status),
                    if (engine.serverRunning) stringResource(R.string.status_running)
                    else if (engine.serverStatus.isBlank() || engine.serverStatus == "stopped") stringResource(R.string.status_not_running)
                    else engine.serverStatus
                )
                engine.serverModelId?.let { KeyValueRow(stringResource(R.string.loaded_model), it) }
                engine.engineVersion?.let { KeyValueRow(stringResource(R.string.engine_version), it) }
                engine.backend?.let { KeyValueRow(stringResource(R.string.backend), it) }
                if (engine.serverRunning) KeyValueRow(stringResource(R.string.uptime), fmtUptime(engine.uptimeSec))
                engine.context?.let { KeyValueRow(stringResource(R.string.context), it) }
                engine.priority?.let { KeyValueRow(stringResource(R.string.priority), it) }
                engine.serverBinary?.let { KeyValueRow(stringResource(R.string.binary), it) }
                if (engine.serverPort != null) KeyValueRow("Port", engine.serverPort.toString())
                engine.serverError?.let { Text(it, color = NostromaColors.Error, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp)) }
                if (engine.dirty) {
                    Spacer(Modifier.height(6.dp))
                    Text(stringResource(R.string.engine_dirty), color = NostromaColors.AmberDark, fontSize = 12.sp)
                }
            }
            InfoCard(title = stringResource(R.string.runtime)) {
                KeyValueRow(stringResource(R.string.runtime_mode), engine.runtimeMode ?: "–")
                KeyValueRow(stringResource(R.string.memory_fits), if (engine.runtimeFits) stringResource(R.string.yes) else stringResource(R.string.no))
                Spacer(Modifier.height(6.dp))
                if (engine.instances.isEmpty()) {
                    Text(stringResource(R.string.no_model_loaded), color = NostromaColors.InkMuted, fontSize = 13.sp)
                } else {
                    for (instance in engine.instances) {
                        Surface(
                            shape = RectangleShape,
                            color = NostromaColors.PaperDark,
                            border = BorderStroke(1.dp, NostromaColors.LineSoft),
                            modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)
                        ) {
                            Column(Modifier.padding(10.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        instance.name,
                                        modifier = Modifier.weight(1f),
                                        color = NostromaColors.Ink,
                                        fontWeight = FontWeight.Medium,
                                        fontSize = 14.sp
                                    )
                                    Pill(
                                        if (instance.phase.isNotBlank()) instance.phase else instance.status,
                                        if (instance.phase == "generating") NostromaColors.Green else NostromaColors.AmberDark
                                    )
                                }
                                Spacer(Modifier.height(4.dp))
                                Text(instance.apiModelId, color = NostromaColors.InkMuted, fontSize = 12.sp)
                                val details = buildString {
                                    if (instance.maxTokens > 0) append("${instance.tokensUsed} / ${instance.maxTokens} tokens")
                                    if (instance.memoryGb != null) {
                                        if (isNotEmpty()) append(" · ")
                                        append(fmtGb(instance.memoryGb))
                                    }
                                    if (instance.active > 0 || instance.queued > 0) {
                                        if (isNotEmpty()) append(" · ")
                                        append("${instance.active} active · ${instance.queued} queued")
                                    }
                                }
                                if (details.isNotEmpty()) {
                                    Spacer(Modifier.height(3.dp))
                                    Text(details, color = NostromaColors.InkMuted, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }
            InfoCard(title = stringResource(R.string.hardware)) {
                engine.accelerator?.let { KeyValueRow(stringResource(R.string.accelerator), it) }
                engine.backend?.let { KeyValueRow(stringResource(R.string.backend), it) }
                engine.ramTotalGb?.let { KeyValueRow(stringResource(R.string.ram), fmtGb(it)) }
                engine.cpuCores?.let { KeyValueRow(stringResource(R.string.cpu_cores), it.toString()) }
                if (engine.gpus.isNotEmpty()) {
                    KeyValueRow(stringResource(R.string.gpus), engine.gpus.joinToString("\n"))
                }
            }
        }
    }
}

@Composable
fun RemoteModelsScreen(vm: AppViewModel, modifier: Modifier = Modifier) {
    var confirmUnload by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (vm.remoteModelsInfo == null) vm.refreshRemoteModelsInfo()
        if (vm.remoteModels.isEmpty()) vm.refreshRemoteModels()
    }
    Box(modifier) {
        RemoteFrame(
            title = stringResource(R.string.tab_models),
            vm = vm,
            onRefresh = {
                vm.refreshRemoteModelsInfo()
                vm.refreshRemoteModels()
                vm.refreshRemoteEngine()
            }
        ) {
            val info = vm.remoteModelsInfo
            if (info == null) {
                Text(stringResource(R.string.remote_no_data), color = NostromaColors.InkMuted, fontSize = 14.sp)
            } else {
                InfoCard(title = stringResource(R.string.loaded_model)) {
                    Text(
                        info.loaded ?: info.defaultModel ?: stringResource(R.string.no_model_loaded),
                        color = NostromaColors.Ink,
                        fontWeight = FontWeight.Medium,
                        fontSize = 15.sp
                    )
                    info.defaultModel?.let { if (it != info.loaded) KeyValueRow(stringResource(R.string.default_model), it) }
                    info.mode?.let { KeyValueRow(stringResource(R.string.runtime_mode), it) }
                    val diskUsed = info.diskUsedGb
                    val diskFree = info.diskFreeGb
                    if (diskUsed != null || diskFree != null) {
                        KeyValueRow(
                            stringResource(R.string.disk_usage),
                            "${fmtGb(diskUsed)} · ${fmtGb(diskFree)} ${stringResource(R.string.free)}"
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    if (info.instances.isNotEmpty()) {
                        for (instance in info.instances) {
                            Row(
                                Modifier.fillMaxWidth().padding(vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    instance.name,
                                    color = NostromaColors.Ink,
                                    fontSize = 13.sp,
                                    modifier = Modifier.weight(1f)
                                )
                                Text(
                                    "${instance.apiModelId} · ${instance.phase.ifBlank { instance.status }}",
                                    color = NostromaColors.InkMuted,
                                    fontSize = 12.sp
                                )
                            }
                        }
                        Spacer(Modifier.height(6.dp))
                    }
                    val hasLoaded = info.loaded != null || info.instances.isNotEmpty()
                    OutlinedButton(
                        shape = RectangleShape,
                        onClick = { confirmUnload = true },
                        enabled = hasLoaded && vm.remoteWorkingId == null
                    ) {
                        Text(stringResource(R.string.unload_model))
                    }
                }
                if (vm.remoteModels.isNotEmpty()) {
                    InfoCard(title = stringResource(R.string.chat_model)) {
                        for (option in vm.remoteModels) {
                            val selected = option.id == vm.selectedRemoteModel
                            Surface(
                                shape = RectangleShape,
                                color = if (selected) NostromaColors.AmberTint else NostromaColors.PaperDark,
                                border = BorderStroke(1.dp, if (selected) NostromaColors.Amber else NostromaColors.LineSoft),
                                modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp).clickable {
                                    vm.selectRemoteModel(option.id)
                                }
                            ) {
                                Row(Modifier.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(option.name, color = NostromaColors.Ink, fontSize = 13.sp, modifier = Modifier.weight(1f))
                                    if (selected) Text(stringResource(R.string.selected_model), color = NostromaColors.AmberDark, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                }
                InfoCard(title = stringResource(R.string.models_library)) {
                    if (info.variants.isEmpty()) {
                        Text(stringResource(R.string.remote_no_data), color = NostromaColors.InkMuted, fontSize = 13.sp)
                    } else {
                        val ordered = info.variants.sortedWith(
                            compareByDescending<ai.nostroma.android.data.RemoteVariant> { it.loaded }
                                .thenByDescending { it.installed }
                                .thenBy { it.name }
                        )
                        for (variant in ordered) {
                            Column(
                                Modifier.fillMaxWidth().padding(vertical = 6.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(
                                        variant.name,
                                        color = NostromaColors.Ink,
                                        fontWeight = FontWeight.Medium,
                                        fontSize = 14.sp,
                                        modifier = Modifier.weight(1f)
                                    )
                                    val stateLabel = when (variant.state) {
                                        "loaded" -> stringResource(R.string.status_loaded)
                                        "installed" -> stringResource(R.string.status_installed)
                                        "downloading" -> stringResource(R.string.status_downloading)
                                        "loading" -> stringResource(R.string.status_loading)
                                        "available" -> stringResource(R.string.status_available)
                                        else -> variant.state
                                    }
                                    Pill(
                                        stateLabel,
                                        when (variant.state) {
                                            "loaded" -> NostromaColors.Green
                                            "error" -> NostromaColors.Error
                                            else -> NostromaColors.AmberDark
                                        }
                                    )
                                }
                                val meta = buildString {
                                    if (variant.family.isNotBlank()) append(variant.family)
                                    if (variant.quant.isNotBlank()) {
                                        if (isNotEmpty()) append(" · ")
                                        append(variant.quant)
                                    }
                                    if (variant.diskGb != null) {
                                        if (isNotEmpty()) append(" · ")
                                        append(fmtGb(variant.diskGb))
                                    }
                                }
                                if (meta.isNotBlank()) {
                                    Spacer(Modifier.height(2.dp))
                                    Text(meta, color = NostromaColors.InkMuted, fontSize = 12.sp)
                                }
                                variant.error?.let {
                                    Spacer(Modifier.height(2.dp))
                                    Text(it, color = NostromaColors.Error, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if (confirmUnload) {
        AlertDialog(
            shape = RectangleShape,
            onDismissRequest = { confirmUnload = false },
            title = { Text(stringResource(R.string.unload_confirm_title)) },
            text = { Text(stringResource(R.string.unload_confirm_body)) },
            confirmButton = {
                TextButton(onClick = {
                    confirmUnload = false
                    vm.unloadRemoteModel()
                }) { Text(stringResource(R.string.unload_model), color = NostromaColors.Error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmUnload = false }) { Text(stringResource(R.string.cancel)) }
            }
        )
    }
}

@Composable
fun RemoteSkillsScreen(vm: AppViewModel, onBack: (() -> Unit)? = null) {
    LaunchedEffect(Unit) { vm.refreshRemoteSkills() }
    RemoteFrame(
        title = stringResource(R.string.tab_skills),
        vm = vm,
        onRefresh = { vm.refreshRemoteSkills() },
        onBack = onBack
    ) {
        Text(stringResource(R.string.skills_lead), color = NostromaColors.InkMuted, fontSize = 13.sp)
        if (vm.remoteSkills.isEmpty() && !vm.remoteLoading) {
            Text(stringResource(R.string.no_skills), color = NostromaColors.InkMuted, fontSize = 14.sp)
        }
        for (skill in vm.remoteSkills) {
            InfoCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(skill.name, color = NostromaColors.Ink, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                        if (skill.source.isNotBlank()) {
                            Text(skill.source, color = NostromaColors.InkMuted, fontSize = 11.sp)
                        }
                    }
                    SquareSwitch(
                        checked = skill.enabled,
                        onCheckedChange = { vm.toggleRemoteSkill(skill) },
                        enabled = vm.remoteWorkingId == null
                    )
                }
                if (skill.description.isNotBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text(skill.description, color = NostromaColors.Ink, fontSize = 13.sp, lineHeight = 18.sp)
                }
                if (skill.triggers.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        stringResource(R.string.skill_triggers) + ": " + skill.triggers.joinToString(" · "),
                        color = NostromaColors.InkMuted,
                        fontSize = 12.sp
                    )
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    if (skill.useCount > 0) stringResource(R.string.used_times, skill.useCount)
                    else stringResource(R.string.never_used),
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp
                )
            }
        }
    }
}

@Composable
fun RemoteTasksScreen(vm: AppViewModel, onBack: (() -> Unit)? = null) {
    LaunchedEffect(Unit) {
        vm.refreshRemoteTasks()
        while (isActive) {
            delay(3000)
            vm.refreshRemoteTasks(silent = true)
        }
    }
    RemoteFrame(
        title = stringResource(R.string.tab_tasks),
        vm = vm,
        onRefresh = { vm.refreshRemoteTasks() },
        onBack = onBack
    ) {
        Text(stringResource(R.string.tasks_lead), color = NostromaColors.InkMuted, fontSize = 13.sp)
        if (vm.remoteTasks.isEmpty() && !vm.remoteLoading) {
            Text(stringResource(R.string.no_tasks), color = NostromaColors.InkMuted, fontSize = 14.sp)
        }
        val ordered = vm.remoteTasks.sortedWith(
            compareBy<ai.nostroma.android.data.RemoteTask> { it.archived }
                .thenByDescending { it.status == "running" }
                .thenBy { it.title.lowercase() }
        )
        for (task in ordered) {
            InfoCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        task.title,
                        color = NostromaColors.Ink,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 15.sp,
                        modifier = Modifier.weight(1f)
                    )
                    when {
                        task.status == "running" -> Pill(stringResource(R.string.status_running), NostromaColors.Green)
                        task.archived -> Pill(stringResource(R.string.status_archived), NostromaColors.InkMuted)
                        !task.enabled -> Pill(stringResource(R.string.status_paused), NostromaColors.InkMuted)
                        task.status == "error" -> Pill(stringResource(R.string.status_error), NostromaColors.Error)
                        else -> Pill(task.status)
                    }
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    fmtSchedule(task.frequency, task.at, task.timeZone) + " · " + task.mode,
                    color = NostromaColors.InkMuted,
                    fontSize = 12.sp
                )
                task.nextRunAt?.let { KeyValueRow(stringResource(R.string.next_run), fmtStamp(it)) }
                task.lastRunAt?.let { KeyValueRow(stringResource(R.string.last_run), fmtStamp(it)) }
                if (task.prompt.isNotBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        task.prompt,
                        color = NostromaColors.InkMuted,
                        fontSize = 12.sp,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                task.error?.let {
                    Spacer(Modifier.height(4.dp))
                    Text(it, color = NostromaColors.Error, fontSize = 12.sp)
                }
                task.attention?.let {
                    Spacer(Modifier.height(4.dp))
                    Text(it, color = NostromaColors.AmberDark, fontSize = 12.sp)
                }
                task.output?.takeIf { it.isNotBlank() }?.let { output ->
                    Spacer(Modifier.height(6.dp))
                    Text(
                        stringResource(R.string.last_result),
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        output.take(600),
                        color = NostromaColors.Ink,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        maxLines = 8,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Spacer(Modifier.height(8.dp))
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    if (!task.archived) {
                        Text(stringResource(R.string.on_schedule), color = NostromaColors.InkMuted, fontSize = 12.sp)
                        SquareSwitch(
                            checked = task.enabled,
                            onCheckedChange = { vm.remoteTaskAction(task, "toggle") },
                            enabled = task.status != "running" && vm.remoteWorkingId == null
                        )
                        Spacer(Modifier.weight(1f))
                        if (task.status == "running") {
                            OutlinedButton(
                                shape = RectangleShape,
                                onClick = { vm.remoteTaskAction(task, "stop") },
                                enabled = vm.remoteWorkingId == null,
                                contentPadding = PaddingValues(horizontal = 12.dp)
                            ) { Text(stringResource(R.string.stop_task), fontSize = 12.sp) }
                        } else {
                            Button(
                                onClick = { vm.remoteTaskAction(task, "run") },
                                enabled = vm.remoteWorkingId == null,
                                contentPadding = PaddingValues(horizontal = 12.dp),
                                shape = RectangleShape,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = NostromaColors.Amber,
                                    contentColor = NostromaColors.OnAmber
                                )
                            ) { Text(stringResource(R.string.run_now), fontSize = 12.sp) }
                        }
                    } else {
                        Text(stringResource(R.string.task_archived_note), color = NostromaColors.InkMuted, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
fun RemoteWorkspacesScreen(vm: AppViewModel, onBack: (() -> Unit)? = null) {
    LaunchedEffect(Unit) { vm.refreshRemoteWorkspaces() }
    RemoteFrame(
        title = stringResource(R.string.tab_workspaces),
        vm = vm,
        onRefresh = { vm.refreshRemoteWorkspaces() },
        onBack = onBack
    ) {
        Text(stringResource(R.string.workspaces_lead), color = NostromaColors.InkMuted, fontSize = 13.sp)
        if (vm.remoteWorkspaces.isEmpty() && !vm.remoteLoading) {
            Text(stringResource(R.string.no_workspaces), color = NostromaColors.InkMuted, fontSize = 14.sp)
        }
        for (workspace in vm.remoteWorkspaces) {
            InfoCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val dot = remember(workspace.color) {
                        try {
                            if (!workspace.color.isNullOrBlank()) Color(android.graphics.Color.parseColor(workspace.color)) else null
                        } catch (_: Exception) {
                            null
                        }
                    }
                    Box(
                        Modifier
                            .size(10.dp)
                            .background(dot ?: NostromaColors.Amber, RectangleShape)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        workspace.name,
                        color = if (workspace.archived) NostromaColors.InkMuted else NostromaColors.Ink,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 15.sp,
                        modifier = Modifier.weight(1f)
                    )
                    if (workspace.archived) Pill(stringResource(R.string.status_archived), NostromaColors.InkMuted)
                }
                Spacer(Modifier.height(4.dp))
                Text(workspace.path, color = NostromaColors.InkMuted, fontSize = 12.sp)
            }
        }
    }
}

@Composable
fun RemoteMonitorScreen(vm: AppViewModel, onBack: (() -> Unit)? = null) {
    LaunchedEffect(Unit) {
        while (isActive) {
            vm.refreshRemoteMonitor()
            delay(3000)
        }
    }
    RemoteFrame(
        title = stringResource(R.string.tab_monitor),
        vm = vm,
        onRefresh = {
            vm.clearRemoteError()
            vm.refreshRemoteMonitor()
        },
        onBack = onBack
    ) {
        val monitor = vm.remoteMonitor
        if (monitor == null) {
            Text(stringResource(R.string.remote_no_data), color = NostromaColors.InkMuted, fontSize = 14.sp)
        } else {
            InfoCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    NonoFace(
                        size = 36.dp,
                        mood = if (monitor.phase == "generating" || monitor.phase == "reading" || monitor.phase == "thinking") NonoMood.THINKING else NonoMood.IDLE,
                        described = false
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            monitor.phaseLabel.ifBlank { monitor.phase },
                            color = NostromaColors.Ink,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 15.sp
                        )
                        Text(
                            monitor.engineModelId ?: monitor.variantId ?: stringResource(R.string.no_model_loaded),
                            color = NostromaColors.InkMuted,
                            fontSize = 12.sp
                        )
                    }
                    Pill(
                        if (monitor.engineRunning) stringResource(R.string.status_running) else monitor.phase,
                        if (monitor.engineRunning) NostromaColors.Green else NostromaColors.AmberDark
                    )
                }
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                    Metric(stringResource(R.string.output_speed), "${fmt1(monitor.outputTps)} t/s")
                    Metric(stringResource(R.string.prompt_speed), "${fmt1(monitor.promptTps)} t/s")
                    Metric(stringResource(R.string.queue), "${monitor.queueRunning} / ${monitor.queueWaiting}")
                }
                Spacer(Modifier.height(10.dp))
                ProgressRow(
                    stringResource(R.string.context_used),
                    monitor.contextPct,
                    if (monitor.contextMax > 0) "${monitor.contextUsed} / ${monitor.contextMax}" else "–"
                )
            }
            InfoCard(title = stringResource(R.string.speed)) {
                if (monitor.history.isNotEmpty()) {
                    MonitorGraph(monitor.history)
                    Spacer(Modifier.height(8.dp))
                }
                KeyValueRow(stringResource(R.string.output_speed), "${fmt1(monitor.outputTps)} t/s")
                KeyValueRow(stringResource(R.string.prompt_speed), "${fmt1(monitor.promptTps)} t/s")
                KeyValueRow(stringResource(R.string.avg_speed), "${fmt1(monitor.totalsAvgTps)} t/s")
                if (monitor.totalsTtftMs > 0) KeyValueRow(stringResource(R.string.first_token), "${monitor.totalsTtftMs} ms")
            }
            InfoCard(title = stringResource(R.string.hardware)) {
                ProgressRow(
                    stringResource(R.string.gpu_load),
                    monitor.gpuLoad,
                    monitor.gpuLoad?.let { "${fmt1(it)}%" } ?: "–"
                )
                ProgressRow(
                    stringResource(R.string.vram),
                    if (monitor.vramTotalGb != null && monitor.vramTotalGb > 0 && monitor.vramUsedGb != null) monitor.vramUsedGb / monitor.vramTotalGb * 100.0 else null,
                    "${fmtGb(monitor.vramUsedGb)} / ${fmtGb(monitor.vramTotalGb)}"
                )
                ProgressRow(
                    stringResource(R.string.ram),
                    if (monitor.ramTotalGb != null && monitor.ramTotalGb > 0 && monitor.ramUsedGb != null) monitor.ramUsedGb / monitor.ramTotalGb * 100.0 else null,
                    "${fmtGb(monitor.ramUsedGb)} / ${fmtGb(monitor.ramTotalGb)}"
                )
                KeyValueRow(
                    stringResource(R.string.gpu_temp),
                    monitor.gpuTempC?.let { "${fmt1(it)} °C" + (monitor.tempLimitC?.let { " / ${fmt1(it)} °C" } ?: "") } ?: "–"
                )
                monitor.powerW?.let { KeyValueRow(stringResource(R.string.power), "${fmt1(it)} W") }
                monitor.cpuLoad?.let { KeyValueRow(stringResource(R.string.cpu_load), "${fmt1(it)}%") }
                monitor.cpuTempC?.let { KeyValueRow(stringResource(R.string.cpu_temp), "${fmt1(it)} °C") }
            }
            InfoCard(title = stringResource(R.string.totals)) {
                KeyValueRow(stringResource(R.string.requests), monitor.totalsRequests.toString())
                KeyValueRow(stringResource(R.string.tokens_in), monitor.totalsTokensIn.toString())
                KeyValueRow(stringResource(R.string.tokens_out), monitor.totalsTokensOut.toString())
            }
            InfoCard(title = stringResource(R.string.recent_requests)) {
                if (monitor.requests.isEmpty()) {
                    Text(stringResource(R.string.no_requests), color = NostromaColors.InkMuted, fontSize = 13.sp)
                } else {
                    for (request in monitor.requests.take(10)) {
                        Column(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Pill(
                                    request.state.ifBlank { "?" },
                                    when (request.state) {
                                        "done" -> NostromaColors.Green
                                        "error" -> NostromaColors.Error
                                        "generating" -> NostromaColors.AmberDark
                                        else -> NostromaColors.InkMuted
                                    }
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    request.model ?: "",
                                    color = NostromaColors.Ink,
                                    fontSize = 12.sp,
                                    modifier = Modifier.weight(1f),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(fmtStamp(request.at), color = NostromaColors.InkMuted, fontSize = 11.sp)
                            }
                            val detail = buildString {
                                request.tokensOut?.let { append("$it out") }
                                request.tokensIn?.let {
                                    if (isNotEmpty()) append(" · ")
                                    append("$it in")
                                }
                                request.tps?.let {
                                    if (isNotEmpty()) append(" · ")
                                    append("${fmt1(it)} t/s")
                                }
                            }
                            if (detail.isNotBlank()) {
                                Text(detail, color = NostromaColors.InkMuted, fontSize = 11.sp)
                            }
                            request.error?.let {
                                Text(it, color = NostromaColors.Error, fontSize = 11.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Metric(label: String, value: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, color = NostromaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 20.sp)
        Text(label, color = NostromaColors.InkMuted, fontSize = 11.sp)
    }
}

@Composable
private fun MonitorGraph(values: List<Double>) {
    val color = NostromaColors.Amber
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(56.dp)
            .background(NostromaColors.PaperDark, RectangleShape)
            .padding(4.dp)
    ) {
        if (values.isEmpty()) return@Canvas
        val maxValue = (values.maxOrNull() ?: 0.0).coerceAtLeast(1.0).toFloat()
        val width = size.width / values.size
        values.forEachIndexed { index, value ->
            val height = (value.toFloat() / maxValue) * size.height
            drawRect(
                color = color.copy(alpha = 0.85f),
                topLeft = Offset(index * width + 1f, size.height - height),
                size = Size((width - 2f).coerceAtLeast(1f), height.coerceAtLeast(0f))
            )
        }
    }
}

@Composable
fun RemoteHubScreen(vm: AppViewModel, onOpen: (Int) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(
            title = stringResource(R.string.tab_remote),
            subtitle = vm.desktopName
        )
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
        Text(stringResource(R.string.remote_hub_lead), color = NostromaColors.InkMuted, fontSize = 12.sp, lineHeight = 18.sp)
        if (vm.mode != AppMode.REMOTE) {
            Text(stringResource(R.string.remote_only_remote_mode), color = NostromaColors.InkMuted, fontSize = 13.sp)
        } else {
            RemoteHubRow(
                icon = Icons.Default.Build,
                title = stringResource(R.string.tab_engine),
                description = stringResource(R.string.remote_engine_lead),
                onClick = { onOpen(2) }
            )
            RemoteHubRow(
                icon = Icons.Default.Star,
                title = stringResource(R.string.tab_skills),
                description = stringResource(R.string.skills_lead),
                onClick = { onOpen(3) }
            )
            RemoteHubRow(
                icon = Icons.Default.DateRange,
                title = stringResource(R.string.tab_tasks),
                description = stringResource(R.string.tasks_lead),
                onClick = { onOpen(4) }
            )
            RemoteHubRow(
                icon = Icons.Default.List,
                title = stringResource(R.string.tab_workspaces),
                description = stringResource(R.string.workspaces_lead),
                onClick = { onOpen(5) }
            )
            RemoteHubRow(
                icon = Icons.Default.Info,
                title = stringResource(R.string.tab_monitor),
                description = stringResource(R.string.monitor_lead),
                onClick = { onOpen(6) }
            )
        }
        }
    }
}

@Composable
fun LocalMonitorScreen(vm: AppViewModel, onBack: (() -> Unit)? = null) {
    val context = LocalContext.current
    var snapshot by remember { mutableStateOf(DeviceInfo.read(context)) }
    LaunchedEffect(Unit) {
        while (isActive) {
            snapshot = DeviceInfo.read(context)
            delay(3000)
        }
    }
    Column(Modifier.fillMaxSize()) {
        Surface(color = NostromaColors.Surface) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(60.dp)
                    .padding(start = if (onBack != null) 4.dp else 16.dp, end = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (onBack != null) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.Default.ArrowBack, stringResource(R.string.back), tint = NostromaColors.Ink)
                    }
                }
                Column(Modifier.weight(1f)) {
                    Text(
                        stringResource(R.string.tab_monitor).uppercase(),
                        fontFamily = NostromaDisplay,
                        color = NostromaColors.Ink,
                        fontSize = 30.sp,
                        lineHeight = 30.sp,
                        letterSpacing = 1.5.sp
                    )
                    val model = vm.localModelName(vm.selectedLocalModel) ?: stringResource(R.string.no_model)
                    Text(
                        vm.localBackend + " · " + model,
                        color = NostromaColors.InkMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                IconButton(onClick = { snapshot = DeviceInfo.read(context) }) {
                    Icon(Icons.Default.Refresh, stringResource(R.string.refresh), tint = NostromaColors.Ink)
                }
            }
        }
        HorizontalDivider(color = NostromaColors.Line)
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(stringResource(R.string.monitor_local_lead), color = NostromaColors.InkMuted, fontSize = 13.sp)
            InfoCard(title = stringResource(R.string.mode_local)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    NonoFace(
                        size = 36.dp,
                        mood = if (vm.generating || vm.modelLoading) NonoMood.THINKING else NonoMood.IDLE,
                        described = false
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(
                            when {
                                vm.modelLoading -> stringResource(R.string.loading_model)
                                vm.localLoaded -> stringResource(R.string.status_loaded)
                                else -> stringResource(R.string.no_model_loaded)
                            },
                            color = NostromaColors.Ink,
                            fontWeight = FontWeight.Medium,
                            fontSize = 15.sp
                        )
                        Text(
                            vm.localBackend + " · llama.cpp · arm64-v8a",
                            color = NostromaColors.InkMuted,
                            fontSize = 11.sp
                        )
                    }
                    Pill(
                        vm.localBackend,
                        if (vm.localBackend.equals("Vulkan", ignoreCase = true)) NostromaColors.AmberDark else NostromaColors.InkMuted
                    )
                }
                Spacer(Modifier.height(8.dp))
                KeyValueRow(
                    stringResource(R.string.loaded_model),
                    vm.localModelName(vm.selectedLocalModel) ?: stringResource(R.string.no_model_loaded)
                )
                KeyValueRow(stringResource(R.string.context), vm.localContext.toString())
                val threadsLabel = if (vm.localThreads == 0) stringResource(R.string.threads_auto) else vm.localThreads.toString()
                KeyValueRow(stringResource(R.string.local_threads), threadsLabel)
                KeyValueRow(
                    stringResource(R.string.temperature) + " · " + stringResource(R.string.max_tokens),
                    String.format(Locale.US, "%.2f", vm.temperature) + " · " + vm.maxTokens
                )
            }
            InfoCard(title = stringResource(R.string.hardware)) {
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
                KeyValueRow(stringResource(R.string.cpu_cores), snapshot.cpuCores.toString())
                KeyValueRow(
                    stringResource(R.string.accelerator),
                    if (vm.localBackend.equals("Vulkan", ignoreCase = true)) "GPU · Vulkan" else "CPU"
                )
                KeyValueRow(stringResource(R.string.device), snapshot.deviceModel)
                KeyValueRow("Android", snapshot.androidRelease)
            }
            InfoCard(title = stringResource(R.string.settings_storage)) {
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
    }
}

@Composable
private fun RemoteHubRow(icon: ImageVector, title: String, description: String, onClick: () -> Unit) {
    NostromaCard(modifier = Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onClick).padding(14.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Surface(
                shape = RectangleShape,
                color = NostromaColors.AmberTint,
                border = BorderStroke(1.dp, NostromaColors.Amber.copy(alpha = 0.45f)),
                modifier = Modifier.size(38.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(icon, null, tint = NostromaColors.AmberDark, modifier = Modifier.size(19.dp))
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, color = NostromaColors.Ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Text(description, color = NostromaColors.InkMuted, fontSize = 11.sp, lineHeight = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
