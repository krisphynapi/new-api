/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { Globe2, List, Route, UserRound } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { SectionPageLayout } from "@/components/layout";
import type { NavGroup } from "@/components/layout/types";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CacheStatsDialog } from "@/features/system-settings/general/channel-affinity/cache-stats-dialog";
import { useSidebarConfig } from "@/hooks/use-sidebar-config";

import { UserInfoDialog } from "./components/dialogs/user-info-dialog";
import {
  type LogsViewScope,
  UsageLogsProvider,
  useLogsViewScope,
  useUsageLogsContext,
} from "./components/usage-logs-provider";
import { UsageLogsTable } from "./components/usage-logs-table";
import {
  isUsageLogsSectionId,
  USAGE_LOGS_DEFAULT_SECTION,
  type UsageLogsSectionId,
} from "./section-registry";

const route = getRouteApi("/_authenticated/usage-logs/$section");
const TASK_LOG_SECTIONS = ["drawing", "task"] as const;

const SECTION_META: Record<UsageLogsSectionId, { titleKey: string }> = {
  common: {
    titleKey: "Common Logs",
  },
  drawing: {
    titleKey: "Drawing Logs",
  },
  task: {
    titleKey: "Task Logs",
  },
};

function UsageLogsContent() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const params = route.useParams();
  const activeCategory: UsageLogsSectionId =
    params.section && isUsageLogsSectionId(params.section)
      ? params.section
      : USAGE_LOGS_DEFAULT_SECTION;
  const {
    selectedUserId,
    userInfoDialogOpen,
    setUserInfoDialogOpen,
    affinityTarget,
    affinityDialogOpen,
    setAffinityDialogOpen,
    viewMode,
    setViewMode,
  } = useUsageLogsContext();
  const { canManageScope, viewScope, setViewScope } = useLogsViewScope();
  const tabNavGroups = useMemo<NavGroup[]>(
    () => [
      {
        title: "Task Logs",
        items: TASK_LOG_SECTIONS.map((section) => ({
          title: SECTION_META[section].titleKey,
          url: `/usage-logs/${section}`,
        })),
      },
    ],
    [],
  );
  const filteredTabGroups = useSidebarConfig(tabNavGroups);
  const visibleSections = useMemo(
    () =>
      (filteredTabGroups[0]?.items ?? [])
        .map((item) => {
          if (!("url" in item) || typeof item.url !== "string") return null;
          return item.url.split("/").pop() ?? null;
        })
        .filter((section): section is UsageLogsSectionId =>
          Boolean(section && isUsageLogsSectionId(section)),
        ),
    [filteredTabGroups],
  );

  const handleSectionChange = useCallback(
    (section: string) => {
      if (section !== "common") {
        setViewMode("table");
      }
      void navigate({
        to: "/usage-logs/$section",
        params: { section: section as UsageLogsSectionId },
      });
    },
    [navigate, setViewMode],
  );

  const handleViewScopeChange = useCallback(
    (scope: string) => {
      if (scope === "all" || scope === "self") {
        setViewScope(scope as LogsViewScope);
      }
    },
    [setViewScope],
  );

  const handleViewModeChange = useCallback(
    (mode: string) => {
      if (mode === "table" || mode === "route") {
        setViewMode(mode);
      }
    },
    [setViewMode],
  );

  const pageMeta =
    activeCategory === "common" ? SECTION_META.common : SECTION_META.task;
  const showTaskSwitcher =
    activeCategory !== "common" && visibleSections.length > 1;

  return (
    <>
      <SectionPageLayout fixedContent={viewMode === "table"}>
        <SectionPageLayout.Title>
          {t(pageMeta.titleKey)}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {activeCategory === "common" && (
              <Tabs value={viewMode} onValueChange={handleViewModeChange}>
                <TabsList>
                  <TabsTrigger value="table">
                    <List className="size-3.5" />
                    {t("Logs")}
                  </TabsTrigger>
                  <TabsTrigger value="route">
                    <Route className="size-3.5" />
                    {t("Route")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            {canManageScope ? (
              <Tabs value={viewScope} onValueChange={handleViewScopeChange}>
                <TabsList>
                  <TabsTrigger value="self">
                    <UserRound className="size-3.5" />
                    {t("Personal")}
                  </TabsTrigger>
                  <TabsTrigger value="all">
                    <Globe2 className="size-3.5" />
                    {t("Site-wide")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            ) : (
              <Badge variant="secondary">
                <UserRound className="size-3.5" />
                {t("Personal")}
              </Badge>
            )}
          </div>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div
            className={
              viewMode === "table"
                ? "flex h-full min-h-0 flex-col gap-4"
                : "flex flex-col gap-4"
            }
          >
            {showTaskSwitcher && (
              <Tabs value={activeCategory} onValueChange={handleSectionChange}>
                <TabsList className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto">
                  {visibleSections.map((section) => (
                    <TabsTrigger key={section} value={section}>
                      {t(SECTION_META[section].titleKey)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}
            <div className={viewMode === "table" ? "min-h-0 flex-1" : ""}>
              <UsageLogsTable logCategory={activeCategory} />
            </div>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <UserInfoDialog
        userId={selectedUserId}
        open={userInfoDialogOpen}
        onOpenChange={setUserInfoDialogOpen}
      />

      <CacheStatsDialog
        open={affinityDialogOpen}
        onOpenChange={setAffinityDialogOpen}
        target={
          affinityTarget
            ? {
                rule_name: affinityTarget.rule_name || "",
                using_group:
                  affinityTarget.using_group ||
                  affinityTarget.selected_group ||
                  "",
                key_hint: affinityTarget.key_hint || "",
                key_fp: affinityTarget.key_fp || "",
              }
            : null
        }
      />
    </>
  );
}

export function UsageLogs() {
  return (
    <UsageLogsProvider>
      <UsageLogsContent />
    </UsageLogsProvider>
  );
}
