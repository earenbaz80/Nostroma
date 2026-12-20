package ai.nostroma.android.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import ai.nostroma.android.R
import kotlinx.coroutines.launch
import java.text.Normalizer

/**
 * The app's own manual, opened from Settings. One row per thing a person can
 * see or press on Android: what it does, and how or when to use it. The names
 * are the same words the buttons carry.
 */
private data class GuideSpecItem(val nameRes: Int, val textRes: Int)

private data class GuideSpecSection(
    val id: String,
    val titleRes: Int,
    val introRes: Int? = null,
    val items: List<GuideSpecItem>
)

private data class GuideItem(val name: String, val text: String)

private data class GuideSection(
    val id: String,
    val title: String,
    val intro: String?,
    val items: List<GuideItem>
)

private val GUIDE_SPEC_SECTIONS = listOf(
    GuideSpecSection(
        id = "around",
        titleRes = R.string.guide_sec_around,
        introRes = R.string.guide_around_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_around_sidebar_name, R.string.guide_around_sidebar_text),
            GuideSpecItem(R.string.guide_around_new_chat_name, R.string.guide_around_new_chat_text),
            GuideSpecItem(R.string.guide_around_search_name, R.string.guide_around_search_text),
            GuideSpecItem(R.string.guide_around_tasks_name, R.string.guide_around_tasks_text),
            GuideSpecItem(R.string.guide_around_chat_rows_name, R.string.guide_around_chat_rows_text),
            GuideSpecItem(R.string.guide_around_tools_name, R.string.guide_around_tools_text)
        )
    ),
    GuideSpecSection(
        id = "workspaces",
        titleRes = R.string.guide_sec_workspaces,
        introRes = R.string.guide_workspaces_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_workspaces_list_name, R.string.guide_workspaces_list_text),
            GuideSpecItem(R.string.guide_workspaces_add_name, R.string.guide_workspaces_add_text),
            GuideSpecItem(R.string.guide_workspaces_menu_name, R.string.guide_workspaces_menu_text),
            GuideSpecItem(R.string.guide_workspaces_archived_name, R.string.guide_workspaces_archived_text)
        )
    ),
    GuideSpecSection(
        id = "chat",
        titleRes = R.string.guide_sec_chat,
        introRes = R.string.guide_chat_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_chat_message_box_name, R.string.guide_chat_message_box_text),
            GuideSpecItem(R.string.guide_chat_add_menu_name, R.string.guide_chat_add_menu_text),
            GuideSpecItem(R.string.guide_chat_add_files_name, R.string.guide_chat_add_files_text),
            GuideSpecItem(R.string.guide_chat_add_project_name, R.string.guide_chat_add_project_text),
            GuideSpecItem(R.string.guide_chat_project_label_name, R.string.guide_chat_project_label_text),
            GuideSpecItem(R.string.guide_chat_mode_chip_name, R.string.guide_chat_mode_chip_text),
            GuideSpecItem(R.string.guide_chat_skills_name, R.string.guide_chat_skills_text),
            GuideSpecItem(R.string.guide_chat_microphone_name, R.string.guide_chat_microphone_text),
            GuideSpecItem(R.string.guide_chat_response_settings_name, R.string.guide_chat_response_settings_text),
            GuideSpecItem(R.string.guide_chat_options_name, R.string.guide_chat_options_text),
            GuideSpecItem(R.string.guide_chat_message_actions_name, R.string.guide_chat_message_actions_text),
            GuideSpecItem(R.string.guide_chat_header_name, R.string.guide_chat_header_text)
        )
    ),
    GuideSpecSection(
        id = "modes",
        titleRes = R.string.guide_sec_modes,
        introRes = R.string.guide_modes_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_modes_local_name, R.string.guide_modes_local_text),
            GuideSpecItem(R.string.guide_modes_remote_name, R.string.guide_modes_remote_text),
            GuideSpecItem(R.string.guide_modes_pairing_name, R.string.guide_modes_pairing_text),
            GuideSpecItem(R.string.guide_modes_switch_name, R.string.guide_modes_switch_text)
        )
    ),
    GuideSpecSection(
        id = "local",
        titleRes = R.string.guide_sec_local,
        introRes = R.string.guide_local_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_local_models_name, R.string.guide_local_models_text),
            GuideSpecItem(R.string.guide_local_download_name, R.string.guide_local_download_text),
            GuideSpecItem(R.string.guide_local_load_name, R.string.guide_local_load_text),
            GuideSpecItem(R.string.guide_local_engine_name, R.string.guide_local_engine_text),
            GuideSpecItem(R.string.guide_local_monitor_name, R.string.guide_local_monitor_text),
            GuideSpecItem(R.string.guide_local_limits_name, R.string.guide_local_limits_text)
        )
    ),
    GuideSpecSection(
        id = "remote",
        titleRes = R.string.guide_sec_remote,
        introRes = R.string.guide_remote_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_remote_hub_name, R.string.guide_remote_hub_text),
            GuideSpecItem(R.string.guide_remote_engine_name, R.string.guide_remote_engine_text),
            GuideSpecItem(R.string.guide_remote_models_name, R.string.guide_remote_models_text),
            GuideSpecItem(R.string.guide_remote_skills_name, R.string.guide_remote_skills_text),
            GuideSpecItem(R.string.guide_remote_tasks_name, R.string.guide_remote_tasks_text),
            GuideSpecItem(R.string.guide_remote_workspaces_name, R.string.guide_remote_workspaces_text),
            GuideSpecItem(R.string.guide_remote_monitor_name, R.string.guide_remote_monitor_text)
        )
    ),
    GuideSpecSection(
        id = "workbench",
        titleRes = R.string.guide_sec_workbench,
        introRes = R.string.guide_workbench_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_workbench_open_name, R.string.guide_workbench_open_text),
            GuideSpecItem(R.string.guide_workbench_live_name, R.string.guide_workbench_live_text),
            GuideSpecItem(R.string.guide_workbench_terminal_name, R.string.guide_workbench_terminal_text),
            GuideSpecItem(R.string.guide_workbench_browser_name, R.string.guide_workbench_browser_text),
            GuideSpecItem(R.string.guide_workbench_files_name, R.string.guide_workbench_files_text),
            GuideSpecItem(R.string.guide_workbench_run_name, R.string.guide_workbench_run_text)
        )
    ),
    GuideSpecSection(
        id = "settings",
        titleRes = R.string.guide_sec_settings,
        introRes = R.string.guide_settings_intro,
        items = listOf(
            GuideSpecItem(R.string.guide_settings_appearance_name, R.string.guide_settings_appearance_text),
            GuideSpecItem(R.string.guide_settings_models_name, R.string.guide_settings_models_text),
            GuideSpecItem(R.string.guide_settings_storage_name, R.string.guide_settings_storage_text),
            GuideSpecItem(R.string.guide_settings_engine_name, R.string.guide_settings_engine_text),
            GuideSpecItem(R.string.guide_settings_phone_name, R.string.guide_settings_phone_text),
            GuideSpecItem(R.string.guide_settings_about_name, R.string.guide_settings_about_text),
            GuideSpecItem(R.string.guide_settings_guide_name, R.string.guide_settings_guide_text)
        )
    )
)

private val GUIDE_MARKS = Regex("\\p{Mn}+")

private fun normalizeGuide(text: String): String =
    Normalizer.normalize(text.trim().lowercase(), Normalizer.Form.NFD).replace(GUIDE_MARKS, "")

@Composable
fun GuideContent(modifier: Modifier = Modifier) {
    var query by rememberSaveable { mutableStateOf("") }
    val folded = remember { mutableStateMapOf<String, Boolean>() }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    val sections = mutableListOf<GuideSection>()
    for (spec in GUIDE_SPEC_SECTIONS) {
        val items = mutableListOf<GuideItem>()
        for (item in spec.items) {
            items += GuideItem(stringResource(item.nameRes), stringResource(item.textRes))
        }
        sections += GuideSection(
            id = spec.id,
            title = stringResource(spec.titleRes),
            intro = spec.introRes?.let { stringResource(it) },
            items = items
        )
    }

    val q = normalizeGuide(query)
    val searching = q.isNotEmpty()
    val visibleSections = if (!searching) {
        sections
    } else {
        sections.mapNotNull { section ->
            val titleHit = normalizeGuide(section.title).contains(q)
            val introHit = section.intro?.let { normalizeGuide(it).contains(q) } == true
            val matchingItems = section.items.filter {
                normalizeGuide(it.name).contains(q) || normalizeGuide(it.text).contains(q)
            }
            when {
                titleHit || introHit -> section
                matchingItems.isNotEmpty() -> section.copy(items = matchingItems)
                else -> null
            }
        }
    }
    val allFolded = visibleSections.isNotEmpty() && visibleSections.all { folded[it.id] == true }

    LaunchedEffect(query) {
        if (query.isNotBlank()) listState.scrollToItem(0)
    }

    Column(modifier.fillMaxSize()) {
        Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp)) {
            Text(
                stringResource(R.string.guide_title),
                color = NostromaColors.Ink,
                fontSize = 18.sp,
                fontWeight = FontWeight.SemiBold
            )
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.guide_lead),
                color = NostromaColors.InkMuted,
                fontSize = 12.sp,
                lineHeight = 18.sp
            )
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                singleLine = true,
                shape = RectangleShape,
                placeholder = { Text(stringResource(R.string.guide_search_hint), fontSize = 13.sp) },
                leadingIcon = {
                    Icon(Icons.Default.Search, null, tint = NostromaColors.InkMuted, modifier = Modifier.size(18.dp))
                },
                trailingIcon = if (query.isNotEmpty()) {
                    {
                        IconButton(onClick = { query = "" }) {
                            Icon(
                                Icons.Default.Close,
                                stringResource(R.string.guide_clear),
                                tint = NostromaColors.InkMuted,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                } else {
                    null
                },
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(6.dp))
        }

        if (!searching) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(
                    Modifier
                        .weight(1f)
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    visibleSections.forEachIndexed { index, section ->
                        TextButton(
                            onClick = {
                                folded[section.id] = false
                                scope.launch { listState.animateScrollToItem(index) }
                            },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                        ) {
                            Text(
                                section.title,
                                color = NostromaColors.InkSoft,
                                fontSize = 11.sp,
                                maxLines = 1
                            )
                        }
                    }
                }
                TextButton(
                    onClick = { for (section in visibleSections) folded[section.id] = !allFolded },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Text(
                        stringResource(if (allFolded) R.string.guide_expand_all else R.string.guide_collapse_all),
                        color = NostromaColors.AmberDark,
                        fontSize = 11.sp,
                        maxLines = 1
                    )
                }
            }
        } else {
            Text(
                stringResource(R.string.guide_matches, visibleSections.sumOf { it.items.size }),
                color = NostromaColors.InkMuted,
                fontSize = 11.sp,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)
            )
        }

        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (visibleSections.isEmpty()) {
                item {
                    Text(
                        stringResource(R.string.guide_no_results),
                        color = NostromaColors.InkMuted,
                        fontSize = 13.sp,
                        lineHeight = 19.sp
                    )
                }
            }
            itemsIndexed(visibleSections, key = { _, section -> section.id }) { _, section ->
                GuideSectionCard(
                    section = section,
                    folded = !searching && folded[section.id] == true,
                    searching = searching,
                    onToggle = { if (!searching) folded[section.id] = !(folded[section.id] ?: false) }
                )
            }
        }
    }
}

@Composable
private fun GuideSectionCard(
    section: GuideSection,
    folded: Boolean,
    searching: Boolean,
    onToggle: () -> Unit
) {
    NostromaCard {
        Column(Modifier.fillMaxWidth()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .clickable(enabled = !searching, onClick = onToggle)
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    section.title,
                    color = NostromaColors.Ink,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f)
                )
                if (!searching) {
                    Icon(
                        Icons.Default.KeyboardArrowDown,
                        stringResource(R.string.guide_fold_section),
                        tint = NostromaColors.InkMuted,
                        modifier = Modifier.size(18.dp).rotate(if (folded) -90f else 0f)
                    )
                }
            }
            if (!folded) {
                Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 14.dp)) {
                    section.intro?.let {
                        Text(it, color = NostromaColors.InkMuted, fontSize = 12.sp, lineHeight = 18.sp)
                        Spacer(Modifier.height(8.dp))
                    }
                    section.items.forEachIndexed { index, item ->
                        if (index > 0) {
                            Spacer(Modifier.height(9.dp))
                            HorizontalDivider(color = NostromaColors.LineSoft)
                            Spacer(Modifier.height(9.dp))
                        }
                        Text(
                            item.name,
                            color = NostromaColors.Ink,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                        Spacer(Modifier.height(2.dp))
                        Text(
                            item.text,
                            color = NostromaColors.InkSoft,
                            fontSize = 12.sp,
                            lineHeight = 18.sp
                        )
                    }
                }
            }
        }
    }
}
