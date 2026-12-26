// ==UserScript==
// @name         asmr.one plus
// @namespace    asmr-one-plus
// @version      2.3.0
// @description  为 asmr.one 提供单人出演筛选、播放进度保存、播放历史、本地关注、字幕标记和数据管理，并补充界面与播放器操作提示；支持通过 GitHub Gist 在多台设备间自动同步，并适配手机屏幕。
// @match        https://asmr.one/*
// @match        https://www.asmr.one/*
// @match        https://asmr-100.com/*
// @match        https://www.asmr-100.com/*
// @match        https://asmr-200.com/*
// @match        https://www.asmr-200.com/*
// @match        https://asmr-300.com/*
// @match        https://www.asmr-300.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @connect      api.github.com
// @connect      gist.githubusercontent.com
// @run-at       document-idle
// @downloadURL https://update.sleazyfork.org/scripts/603419/asmrone%20plus.user.js
// @updateURL https://update.sleazyfork.org/scripts/603419/asmrone%20plus.meta.js
// ==/UserScript==

'use strict';
(() => {
  /*! 脚本版本号，改版本时和上面的 @version 一起改；同步时会记下写数据的版本，用来照顾旧版设备。 */
  var SCRIPT_VERSION = "2.3.0";
  /*! 网站接入与通用 DOM 工具。当前依赖 Vue 2 的 #q-app.__vue__，网站升级框架时需先检查此处。 */
  var LOG_PREFIX = "[asmr.one plus]";
  var log = (...args) => console.log(LOG_PREFIX, ...args);
  var pageWindow = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  var SITE_API_KEYS = Object.freeze({
    "asmr.one": "original",
    "asmr-100.com": "mirror-100",
    "asmr-200.com": "mirror-200",
    "asmr-300.com": "mirror-300"
  });
  var siteHost = pageWindow.location.hostname.toLowerCase().replace(/^www\./, "");
  /*! 一直等到网站启动，不设期限：网速慢时网站可能十几秒后才出来，提前放弃的话脚本的所有功能（包括“仅单人出演”）都不会出现，只能刷新。
   * 前 15 秒每 0.2 秒看一次，之后每秒看一次。 */
  function waitForApp(slowAfterMs = 15e3) {
    return new Promise((resolve) => {
      const started = Date.now();
      let warned = false;
      (function poll() {
        const el2 = pageWindow.document.querySelector("#q-app");
        const vm = el2 && el2.__vue__;
        if (vm && vm.$store) return resolve(vm);
        const slow = Date.now() - started > slowAfterMs;
        if (slow && !warned) {
          warned = true;
          console.warn(LOG_PREFIX, "网站还没启动，继续等待");
        }
        setTimeout(poll, slow ? 1e3 : 200);
      })();
    });
  }
  function formatTime(seconds) {
    const s = Math.max(0, Math.floor(seconds || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor(s % 3600 / 60);
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
  }
  function el(tag, attrs = {}, children = []) {
    const node = pageWindow.document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "class") node.className = value;
      else node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) {
      if (child != null) node.append(child);
    }
    return node;
  }
  function notify(vm, message) {
    if (vm.$q && typeof vm.$q.notify === "function") {
      vm.$q.notify({ message, position: "bottom-right", timeout: 2500 });
    } else {
      log(message);
    }
  }
  /*! 脚本界面文案与语言通知。文案值可为字符串或格式化函数，新增键时同步维护三种语言。 */
  var plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  var MESSAGES = {
    "zh-CN": {
      justNow: "刚刚",
      minutesAgo: (n) => `${n} 分钟前`,
      hoursAgo: (n) => `${n} 小时前`,
      daysAgo: (n) => `${n} 天前`,
      subtitleMatchFailed: "字幕匹配失败，请在作品页重试",
      resumeFailed: "无法直接续播，已打开作品页",
      subtitleLoadFailed: "字幕加载失败，可重新选择字幕重试；也可以把字幕文件下载下来，在字幕面板 ⋮ 里用「加载本地字幕」打开",
      listenedTo: (time) => `上次 ${time}`,
      history: "播放历史",
      trackLine: (playing, title) => `${playing ? "正在播放" : "上次听到"}：${title}`,
      nowPlaying: "正在播放",
      finished: "已听完",
      replay: "重新播放",
      historyPlay: "播放",
      resume: "继续播放",
      today: "今天",
      yesterday: "昨天",
      earlier: "更早",
      removeFromHistory: "从历史中删除",
      confirmRemoveHistory: "从播放历史中删除？续播进度会保留。",
      remove: "删除",
      workCount: (n) => `${n} 部作品`,
      confirmClearHistory: "清空全部播放历史？关注和播放进度会保留。",
      clearHistory: "清空历史",
      confirmClearProgress: "清除全部播放进度？播放历史里的位置也会一起清掉，听过的作品和关注会保留。",
      clearProgress: "清除全部播放进度",
      clearTrackProgress: "清除这条音轨的播放进度",
      confirmClearTrackProgress: "清除这条音轨的播放进度？",
      resetCurrentNotice: "当前音轨将暂停并回到开头。",
      clearTrackProgressButton: "清除进度",
      dataManagement: "数据管理",
      clearProgressHint: (n) => `播放进度（${n} 条）`,
      clearAllHint: "全部数据",
      close: "关闭",
      playerQueue: "查看播放队列",
      playerModeNames: { order: "顺序播放", "all repeat": "列表循环", "repeat once": "单曲循环", shuffle: "随机播放" },
      playerModeHint: (mode) => `播放模式：${mode}（点击切换）`,
      playerDesktopSubtitles: "切换为桌面字幕（画中画）",
      playerInlineSubtitles: "切换为页面内字幕",
      playerSelectSubtitles: "查看或选择字幕",
      playerLoadSubtitles: "加载本地字幕",
      playerMoreActions: "更多操作",
      historyEmpty: "还没有播放记录",
      historyMore: (n, rest) => `再显示 ${n} 部（还有 ${rest} 部）`,
      following: "我的关注",
      typeLabel: { va: "声优", tag: "标签", circle: "社团" },
      soloWorksOnly: "仅单人出演",
      soloWorksLoading: "正在整理单人作品…",
      soloWorksLoadingPages: "正在计算总数和页码…",
      inbox: "默认分组",
      tab: (label, n) => `${label}（${n}）`,
      followHint: (type) => `点${type}名字后面的 ☆ 关注，或点“＋ 添加”`,
      loadingCounts: "正在更新作品数量…",
      refreshCounts: (time) => `刷新作品数量（每 5 分钟自动更新${time ? `，最近更新 ${time}` : ""}）。各分组按作品数量从多到少排列`,
      countError: "更新失败，保留上次数量；未匹配项显示未知，可重试",
      newGroupPrompt: "新分组的名字",
      groupNameInvalid: "分组名为空或已存在",
      newGroup: "＋ 新建分组",
      addTitle: "多个名字用分号分隔。",
      addPrompt: (group, type) => `添加到“${group}”：多个${type}用分号分隔。`,
      add: "＋ 添加",
      renamePrompt: "分组的新名字",
      rename: "改名",
      confirmDeleteGroup: (group, n, inbox) => `删除分组“${group}”？里面的${n}项会移到“${inbox}”。`,
      deleteGroup: "删除分组",
      clearGroup: "清空",
      confirmClearGroup: (group, n, type) => `取消关注“${group}”里的全部 ${n} 个${type}？此操作不能撤销，建议先导出备份。`,
      unknown: "未知",
      works: (n) => `${n} 部`,
      follow: "关注",
      unfollow: "取消关注",
      moveToNamed: (group) => `移到「${group}」`,
      groupActions: "分组操作",
      renameHint: "点击改名",
      chipHint: "拖到其他分组可移动；右键或长按有更多操作",
      chipHintSingle: "右键或长按有更多操作",
      chipHintTouch: "长按可移到其他分组或取消关注",
      confirmUnfollow: (name) => `取消关注“${name}”？`,
      followed: (on, name) => `${on ? "已关注" : "已取消关注"}：${name}`,
      starLabel: (on, name) => `${on ? "取消关注" : "关注"}：${name}`,
      followMenu: (on, type) => `${on ? "取消关注" : "关注"}${type}`,
      backupBadList: "备份列表格式或数量不正确",
      backupBadText: "备份文本字段不正确",
      backupBadNumber: "备份数值字段不正确",
      backupBadTrack: "音轨标识不正确",
      backupBadStructure: "备份数据结构不正确",
      backupBadWork: "历史作品标识不正确",
      backupBadSource: "作品来源标识不正确",
      backupTrackMismatch: "历史作品与音轨不匹配",
      backupBadProgress: "播放进度格式不正确",
      backupTooManyProgress: "进度记录过多",
      backupBadFollow: "关注项格式不正确",
      backupInvalidFile: "备份文件过大或格式不正确",
      backupNotJson: "文件不是有效的 JSON 备份",
      backupUnsupported: "不是受支持的脚本数据备份",
      storageFailed: "存储写入失败；请保留导出的备份并检查脚本管理器存储",
      importRolledBack: "导入未完成，已恢复原数据",
      exportSkipped: (n) => `已导出备份；有 ${n} 条无法识别的本地记录未包含在内`,
      exportFailed: "备份导出失败，请检查本地数据和下载权限",
      backupTooLarge: "备份文件不能超过 10 MB",
      importConfirm: (follows, works, tracks, skipped, marks = 0) => `备份包含 ${follows} 个关注、${works} 部历史作品、${tracks} 条音轨进度${marks ? `、${marks} 个字幕标记` : ""}。

导入会合并数据，不删除现有关注；相同关注保留本地分组，播放记录取更新时间较新的。建议先导出当前数据。${skipped ? `

注意：本地有 ${skipped} 条无法识别的记录，合并后不会保留。` : ""}

确定导入？`,
      importDone: "备份已导入并合并",
      importFailed: "备份导入失败",
      backup: "备份与导入",
      exportBackup: "导出全部数据",
      importBackup: "导入全部数据",
      backupHint: "备份",
      playlistRemoveHint: "移出这个收藏夹（作品本身不受影响）",
      playlistRemoveTitle: "移出收藏夹",
      playlistRemoveConfirm: (code) => code ? `把 ${code} 移出这个收藏夹？` : "把这部作品移出这个收藏夹？",
      playlistRemoveOk: "移出",
      playlistPick: "批量移出作品",
      playlistPickCount: (n) => n ? `已选 ${n} 部` : "点作品来选",
      playlistPickCard: "选中或取消选中这部作品",
      playlistPickPage: "全选本页",
      playlistPickAll: (n) => `全选 ${n} 部`,
      playlistPickNone: "全不选",
      playlistPickExit: "退出批量移出",
      playlistPickLoading: "正在读取…",
      playlistPickLoadFailed: "没能读到整个收藏夹，已选的作品没变",
      playlistPickRemoving: (done, total) => `正在移出 ${done}/${total}`,
      playlistPickTitle: (n) => `移出 ${n} 部作品`,
      playlistPickConfirm: (name, codes, n, hidden) => `从${name ? `「${name}」` : "这个收藏夹"}移出 ${codes.join("、")}${n > codes.length ? ` 等 ${n} 部` : ""}？${hidden ? `其中 ${hidden} 部不在当前页面上。` : ""}作品本身不受影响。`,
      playlistPickDone: (n) => `已移出 ${n} 部作品`,
      playlistPickPartial: (done, left) => `${done ? `已移出 ${done} 部，` : ""}${left} 部没能移出，仍保持选中，可以再试一次`,
      cancel: "取消",
      clearAllMenu: "清除全部数据",
      clearAllConfirm: "清空关注、历史、播放进度和字幕标记？此操作不能撤销。"
    },
    ja: {
      justNow: "たった今",
      minutesAgo: (n) => `${n} 分前`,
      hoursAgo: (n) => `${n} 時間前`,
      daysAgo: (n) => `${n} 日前`,
      subtitleMatchFailed: "字幕を割り当てられませんでした。作品ページで再試行してください",
      resumeFailed: "ここから再開できないため、作品ページを開きました",
      subtitleLoadFailed: "字幕を読み込めませんでした。字幕を選び直すと再試行します。字幕ファイルをダウンロードして、字幕パネルの ⋮ の「ローカル字幕を読み込む」から開くこともできます",
      listenedTo: (time) => `前回 ${time}`,
      history: "再生履歴",
      trackLine: (playing, title) => `${playing ? "再生中" : "前回の位置"}：${title}`,
      nowPlaying: "再生中",
      finished: "再生済み",
      replay: "最初から再生",
      historyPlay: "再生",
      resume: "続きから再生",
      today: "今日",
      yesterday: "昨日",
      earlier: "それ以前",
      removeFromHistory: "履歴から削除",
      confirmRemoveHistory: "再生履歴から削除しますか？再開位置は残ります。",
      remove: "削除",
      workCount: (n) => `${n} 作品`,
      confirmClearHistory: "すべての再生履歴を消去しますか？フォローと再開位置は残ります。",
      clearHistory: "履歴を消去",
      confirmClearProgress: "すべての再開位置を消去しますか？履歴の再生位置も消えます。聴いた作品とフォローは残ります。",
      clearProgress: "すべての再開位置を消去",
      clearTrackProgress: "このトラックの再開位置を消去",
      confirmClearTrackProgress: "このトラックの再開位置を消去しますか？",
      resetCurrentNotice: "現在のトラックを一時停止し、先頭に戻します。",
      clearTrackProgressButton: "再開位置を消去",
      dataManagement: "データ管理",
      clearProgressHint: (n) => `再開位置（${n} 件）`,
      clearAllHint: "すべてのデータ",
      close: "閉じる",
      playerQueue: "再生キューを表示",
      playerModeNames: { order: "順番再生", "all repeat": "全曲リピート", "repeat once": "1曲リピート", shuffle: "シャッフル" },
      playerModeHint: (mode) => `再生モード：${mode}（クリックで切替）`,
      playerDesktopSubtitles: "デスクトップ字幕に切替（ピクチャーインピクチャー）",
      playerInlineSubtitles: "ページ内字幕に切替",
      playerSelectSubtitles: "字幕を表示・選択",
      playerLoadSubtitles: "ローカル字幕を読み込む",
      playerMoreActions: "その他の操作",
      historyEmpty: "まだ再生履歴がありません",
      historyMore: (n, rest) => `さらに ${n} 件表示（残り ${rest} 件）`,
      following: "フォロー中",
      typeLabel: { va: "声優", tag: "タグ", circle: "サークル" },
      soloWorksOnly: "単独出演のみ",
      soloWorksLoading: "単独出演作品を読み込み中…",
      soloWorksLoadingPages: "作品数とページ数を集計中…",
      inbox: "デフォルト",
      tab: (label, n) => `${label}（${n}）`,
      followHint: (type) => `${type}名の後ろの ☆、または「＋ 追加」でフォロー`,
      loadingCounts: "作品数を更新中…",
      refreshCounts: (time) => `作品数を更新（5 分ごとに自動更新${time ? `、最終更新 ${time}` : ""}）。各グループは作品数の多い順に並びます`,
      countError: "更新できませんでした。前回の作品数を表示しています（不明の項目は再試行できます）",
      newGroupPrompt: "新しいグループの名前",
      groupNameInvalid: "グループ名が空か、すでに存在します",
      newGroup: "＋ 新しいグループ",
      addTitle: "セミコロンで区切ってください",
      addPrompt: (group, type) => `「${group}」に追加：${type}の名前を入力（セミコロンで区切る）`,
      add: "＋ 追加",
      renamePrompt: "グループの新しい名前",
      rename: "名前を変更",
      confirmDeleteGroup: (group, n, inbox) => `グループ「${group}」を削除しますか？中の ${n} 件は「${inbox}」に移ります。`,
      deleteGroup: "グループを削除",
      clearGroup: "空にする",
      confirmClearGroup: (group, n, type) => `「${group}」の${type} ${n} 件をすべてフォロー解除しますか？元に戻せないため、先にバックアップを書き出すことをおすすめします。`,
      unknown: "不明",
      works: (n) => `${n} 作品`,
      follow: "フォロー",
      unfollow: "フォロー解除",
      moveToNamed: (group) => `「${group}」へ移動`,
      groupActions: "グループの操作",
      renameHint: "クリックして名前を変更",
      chipHint: "ほかのグループへドラッグで移動。右クリックか長押しでメニュー",
      chipHintSingle: "右クリックか長押しでメニュー",
      chipHintTouch: "長押しでグループ移動やフォロー解除",
      confirmUnfollow: (name) => `「${name}」のフォローを解除しますか？`,
      followed: (on, name) => `${on ? "フォローしました" : "フォローを解除しました"}：${name}`,
      starLabel: (on, name) => `${on ? "フォロー解除" : "フォロー"}：${name}`,
      followMenu: (on, type) => `${type}を${on ? "フォロー解除" : "フォロー"}`,
      backupBadList: "バックアップのリストの形式か件数が正しくありません",
      backupBadText: "バックアップの文字列の項目が正しくありません",
      backupBadNumber: "バックアップの数値の項目が正しくありません",
      backupBadTrack: "トラック ID が正しくありません",
      backupBadStructure: "バックアップのデータ構造が正しくありません",
      backupBadWork: "履歴の作品 ID が正しくありません",
      backupBadSource: "作品番号が正しくありません",
      backupTrackMismatch: "履歴の作品とトラックが一致しません",
      backupBadProgress: "再生位置の形式が正しくありません",
      backupTooManyProgress: "再生位置の記録が多すぎます",
      backupBadFollow: "フォロー項目の形式が正しくありません",
      backupInvalidFile: "バックアップファイルが大きすぎるか、形式が正しくありません",
      backupNotJson: "有効な JSON バックアップではありません",
      backupUnsupported: "このスクリプトのバックアップではありません",
      storageFailed: "保存に失敗しました。書き出したバックアップを残し、スクリプトマネージャーの保存領域を確認してください",
      importRolledBack: "読み込みを完了できなかったため、元のデータに戻しました",
      exportSkipped: (n) => `バックアップを書き出しました。認識できないローカル記録 ${n} 件は含まれていません`,
      exportFailed: "バックアップを書き出せませんでした。ローカルデータとダウンロードの許可を確認してください",
      backupTooLarge: "バックアップファイルは 10 MB 以下にしてください",
      importConfirm: (follows, works, tracks, skipped, marks = 0) => `バックアップにはフォロー ${follows} 件、履歴 ${works} 作品、トラックの再生位置 ${tracks} 件${marks ? `、字幕マーク ${marks} 件` : ""}が含まれます。

読み込むとデータを統合します。今のフォローは削除されず、同じフォローはローカルのグループのまま、再生記録は新しいほうを残します。先に今のデータを書き出しておくことをおすすめします。${skipped ? `

注意：認識できないローカル記録が ${skipped} 件あり、統合後は残りません。` : ""}

読み込みますか？`,
      importDone: "バックアップを読み込んで統合しました",
      importFailed: "バックアップを読み込めませんでした",
      backup: "バックアップと復元",
      exportBackup: "すべてのデータを書き出す",
      importBackup: "すべてのデータを読み込む",
      backupHint: "バックアップ",
      playlistRemoveHint: "このコレクションから外す（作品自体は削除されません）",
      playlistRemoveTitle: "コレクションから外す",
      playlistRemoveConfirm: (code) => code ? `${code} をこのコレクションから外しますか？` : "この作品をこのコレクションから外しますか？",
      playlistRemoveOk: "外す",
      playlistPick: "作品をまとめて外す",
      playlistPickCount: (n) => n ? `${n} 件選択中` : "作品をタップして選択",
      playlistPickCard: "この作品を選択／選択解除",
      playlistPickPage: "このページを全選択",
      playlistPickAll: (n) => `${n} 件すべて選択`,
      playlistPickNone: "選択解除",
      playlistPickExit: "まとめて外すのをやめる",
      playlistPickLoading: "読み込み中…",
      playlistPickLoadFailed: "コレクション全体を読み込めませんでした。選択はそのままです",
      playlistPickRemoving: (done, total) => `外しています ${done}/${total}`,
      playlistPickTitle: (n) => `${n} 件の作品を外す`,
      playlistPickConfirm: (name, codes, n, hidden) => `${name ? `「${name}」` : "このコレクション"}から ${codes.join("、")}${n > codes.length ? ` など ${n} 件` : ""}を外しますか？${hidden ? `うち ${hidden} 件は現在のページにありません。` : ""}作品自体は削除されません。`,
      playlistPickDone: (n) => `${n} 件の作品を外しました`,
      playlistPickPartial: (done, left) => `${done ? `${done} 件を外しました。` : ""}${left} 件は外せませんでした。選択したままなので、もう一度試せます`,
      cancel: "キャンセル",
      clearAllMenu: "全データを消去",
      clearAllConfirm: "フォロー、履歴、再開位置、字幕マークをすべて削除しますか？元に戻せません。"
    },
    en: {
      justNow: "just now",
      minutesAgo: (n) => `${plural(n, "minute", "minutes")} ago`,
      hoursAgo: (n) => `${plural(n, "hour", "hours")} ago`,
      daysAgo: (n) => `${plural(n, "day", "days")} ago`,
      subtitleMatchFailed: "Couldn’t match subtitles. Try again on the work page.",
      resumeFailed: "Couldn’t resume here, so the work page was opened.",
      subtitleLoadFailed: "Couldn’t load the subtitles. Pick them again to retry, or download the subtitle file and open it with “Load local subtitles” in the subtitle panel’s ⋮ menu.",
      listenedTo: (time) => `Last at ${time}`,
      history: "History",
      trackLine: (playing, title) => `${playing ? "Now playing" : "Last played"}: ${title}`,
      nowPlaying: "Now playing",
      finished: "Finished",
      replay: "Play again",
      historyPlay: "Play",
      resume: "Continue",
      today: "Today",
      yesterday: "Yesterday",
      earlier: "Earlier",
      removeFromHistory: "Remove from history",
      confirmRemoveHistory: "Remove from history? The resume position will be kept.",
      remove: "Remove",
      workCount: (n) => plural(n, "work", "works"),
      confirmClearHistory: "Clear all play history? Follows and playback progress will be kept.",
      clearHistory: "Clear history",
      confirmClearProgress: "Clear all saved playback positions? Positions in History are cleared too; the works you played and your follows are kept.",
      clearProgress: "Clear playback progress",
      clearTrackProgress: "Clear this track’s playback position",
      confirmClearTrackProgress: "Clear this track’s playback progress?",
      resetCurrentNotice: "The current track will be paused and returned to the beginning.",
      clearTrackProgressButton: "Clear progress",
      dataManagement: "Data management",
      clearProgressHint: (n) => `Playback progress (${n})`,
      clearAllHint: "All data",
      close: "Close",
      playerQueue: "Show playback queue",
      playerModeNames: { order: "In order", "all repeat": "Repeat all", "repeat once": "Repeat one", shuffle: "Shuffle" },
      playerModeHint: (mode) => `Playback mode: ${mode} (click to change)`,
      playerDesktopSubtitles: "Switch to desktop subtitles (picture-in-picture)",
      playerInlineSubtitles: "Switch to in-page subtitles",
      playerSelectSubtitles: "View or select subtitles",
      playerLoadSubtitles: "Load local subtitles",
      playerMoreActions: "More actions",
      historyEmpty: "No playback history yet",
      historyMore: (n, rest) => `Show ${n} more (${rest} left)`,
      following: "Following",
      typeLabel: { va: "Voice actors", tag: "Tags", circle: "Circles" },
      typeNoun: { va: "voice actor", tag: "tag", circle: "circle" },
      soloWorksOnly: "Solo performances only",
      soloWorksLoading: "Loading solo works…",
      soloWorksLoadingPages: "Calculating totals and page numbers…",
      inbox: "Default",
      tab: (label, n) => `${label} (${n})`,
      followHint: (type) => `Click the ☆ after a ${type} name, or use “+ Add”`,
      loadingCounts: "Updating counts…",
      refreshCounts: (time) => `Refresh work counts (updates every 5 minutes${time ? `; last updated ${time}` : ""}). Each group is sorted by number of works.`,
      countError: "Update failed. Showing the last counts; unmatched items show as unknown. You can retry.",
      newGroupPrompt: "Name of the new group",
      groupNameInvalid: "The group name is empty or already exists",
      newGroup: "+ New group",
      addTitle: "Separate names with semicolons only",
      addPrompt: (group, type) => `Add to “${group}”: enter ${type} names, separated only by semicolons`,
      add: "+ Add",
      renamePrompt: "New name for the group",
      rename: "Rename",
      confirmDeleteGroup: (group, n, inbox) => `Delete the group “${group}”? ${n === 1 ? "Its 1 item" : `Its ${n} items`} will move to “${inbox}”.`,
      deleteGroup: "Delete group",
      clearGroup: "Clear",
      confirmClearGroup: (group, n, type) => `Unfollow all ${n} ${type}${n === 1 ? "" : "s"} in “${group}”? This cannot be undone, so consider exporting a backup first.`,
      unknown: "Unknown",
      works: (n) => plural(n, "work", "works"),
      follow: "Follow",
      unfollow: "Unfollow",
      moveToNamed: (group) => `Move to “${group}”`,
      groupActions: "Group actions",
      renameHint: "Click to rename",
      chipHint: "Drag to another group to move it. Right-click or long-press for more",
      chipHintSingle: "Right-click or long-press for more",
      chipHintTouch: "Long-press to move it or unfollow",
      confirmUnfollow: (name) => `Unfollow “${name}”?`,
      followed: (on, name) => `${on ? "Followed" : "Unfollowed"}: ${name}`,
      starLabel: (on, name) => `${on ? "Unfollow" : "Follow"} ${name}`,
      followMenu: (on, type) => `${on ? "Unfollow" : "Follow"} ${type}`,
      backupBadList: "A list in the backup has the wrong format or size",
      backupBadText: "A text field in the backup is invalid",
      backupBadNumber: "A number field in the backup is invalid",
      backupBadTrack: "A track ID is invalid",
      backupBadStructure: "The backup’s data structure is invalid",
      backupBadWork: "A work ID in the history is invalid",
      backupBadSource: "A work code is invalid",
      backupTrackMismatch: "A history entry doesn’t match its track",
      backupBadProgress: "A resume position is invalid",
      backupTooManyProgress: "Too many resume positions",
      backupBadFollow: "A followed item is invalid",
      backupInvalidFile: "The backup file is too large or invalid",
      backupNotJson: "This file is not a valid JSON backup",
      backupUnsupported: "This is not a supported backup of this script",
      storageFailed: "Couldn’t write to storage. Keep your exported backup and check the script manager’s storage.",
      importRolledBack: "The import didn’t finish; your original data was restored",
      exportSkipped: (n) => `Backup exported. ${plural(n, "unreadable local record was", "unreadable local records were")} left out.`,
      exportFailed: "Couldn’t export the backup. Check your local data and download permissions.",
      backupTooLarge: "The backup file must be 10 MB or smaller",
      importConfirm: (follows, works, tracks, skipped, marks = 0) => `The backup has ${plural(follows, "follow", "follows")}, ${plural(works, "work", "works")} in history${marks ? `, ${plural(tracks, "track position", "track positions")} and ${plural(marks, "subtitle mark", "subtitle marks")}` : ` and ${plural(tracks, "track position", "track positions")}`}.

Importing merges the data and doesn’t remove any current follows. Follows you already have keep their local group, and the newer play record wins. Consider exporting your current data first.${skipped ? `

Note: ${plural(skipped, "unreadable local record", "unreadable local records")} won’t be kept after merging.` : ""}

Import now?`,
      importDone: "Backup imported and merged",
      importFailed: "Couldn’t import the backup",
      backup: "Backup & import",
      exportBackup: "Export all data",
      importBackup: "Import all data",
      backupHint: "Backup",
      playlistRemoveHint: "Remove from this collection (the work itself is not deleted)",
      playlistRemoveTitle: "Remove from collection",
      playlistRemoveConfirm: (code) => code ? `Remove ${code} from this collection?` : "Remove this work from this collection?",
      playlistRemoveOk: "Remove",
      playlistPick: "Remove several works",
      playlistPickCount: (n) => n ? `${n} selected` : "Tap works to select",
      playlistPickCard: "Select or deselect this work",
      playlistPickPage: "Select page",
      playlistPickAll: (n) => `Select all ${n}`,
      playlistPickNone: "Deselect all",
      playlistPickExit: "Stop selecting",
      playlistPickLoading: "Loading…",
      playlistPickLoadFailed: "Could not load the whole collection. Your selection is unchanged",
      playlistPickRemoving: (done, total) => `Removing ${done}/${total}`,
      playlistPickTitle: (n) => `Remove ${plural(n, "work", "works")}`,
      playlistPickConfirm: (name, codes, n, hidden) => `Remove ${codes.join(", ")}${n > codes.length ? ` and ${n - codes.length} more` : ""} from ${name ? `"${name}"` : "this collection"}?${hidden ? ` ${hidden} of them ${hidden === 1 ? "is" : "are"} not on this page.` : ""} The works themselves are not deleted.`,
      playlistPickDone: (n) => `Removed ${plural(n, "work", "works")}`,
      playlistPickPartial: (done, left) => `${done ? `Removed ${done}. ` : ""}${left} could not be removed and stay selected, so you can try again`,
      cancel: "Cancel",
      clearAllMenu: "Clear all data",
      clearAllConfirm: "Delete all follows, history, playback progress and subtitle marks? This can’t be undone."
    }
  };
  var LOCALE_INFO = {
    "zh-CN": { tag: "zh-CN", api: ["zh-cn", "zh-CN", "zh"] },
    ja: { tag: "ja-JP", api: ["ja-jp", "ja"] },
    en: { tag: "en-US", api: ["en-us", "en"] }
  };
  var localeVm = null;
  var localeListeners = new Set();
  function currentLocale() {
    const locale = String(localeVm && localeVm.$i18n && localeVm.$i18n.locale || "").toLowerCase();
    if (!locale || locale.startsWith("zh")) return "zh-CN";
    return locale.startsWith("ja") ? "ja" : "en";
  }
  function tr(key, ...args) {
    const value = MESSAGES[currentLocale()][key] ?? MESSAGES["zh-CN"][key];
    return typeof value === "function" ? value(...args) : value;
  }
  var typeLabel = (type) => tr("typeLabel")[type];
  var typeNoun = (type) => (tr("typeNoun") || tr("typeLabel"))[type];
  function watchLocale(vm) {
    localeVm = vm;
    if (!vm.$i18n || typeof vm.$watch !== "function") return;
    vm.$watch(() => vm.$i18n.locale, () => {
      for (const fn of localeListeners) {
        try {
          fn();
        } catch (err) {
          console.error(LOG_PREFIX, err);
        }
      }
    });
  }
  function onLocaleChange(fn) {
    localeListeners.add(fn);
    return () => localeListeners.delete(fn);
  }
  function localizedEntityName(entry, fallback) {
    const i18n = entry && entry.i18n;
    for (const key of LOCALE_INFO[currentLocale()].api) {
      const name = i18n && i18n[key] && i18n[key].name;
      if (name) return name;
    }
    return entry && entry.name || fallback;
  }
  function formatAgo(timestamp, now = Date.now()) {
    const diff = Math.max(0, now - timestamp) / 1e3;
    if (diff < 60) return tr("justNow");
    if (diff < 3600) return tr("minutesAgo", Math.floor(diff / 60));
    if (diff < 86400) return tr("hoursAgo", Math.floor(diff / 3600));
    if (diff < 86400 * 30) return tr("daysAgo", Math.floor(diff / 86400));
    return new Date(timestamp).toLocaleDateString(LOCALE_INFO[currentLocale()].tag);
  }
  /*! 持久化统一入口：aop: 前缀下的 GM 存储独立于网站账号，同一已安装脚本可跨匹配域名读取。
   * 写入或删除后通知 onChange 的监听者（同步、各页面刷新据此工作），监听者出错不影响写入。 */
  var storage = {
    listeners: new Set(),
    get(key, fallback) {
      return GM_getValue(`aop:${key}`, fallback);
    },
    set(key, value) {
      GM_setValue(`aop:${key}`, value);
      this.notify(key);
    },
    remove(key) {
      GM_deleteValue(`aop:${key}`);
      this.notify(key);
    },
    notify(key) {
      for (const fn of this.listeners) {
        try {
          fn(key);
        } catch (err) {
          console.error("[asmr.one plus]", err);
        }
      }
    },
    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }
  };
  /*! 本地关注与分组仓库。关注标识优先用网站 ID，别名用于识别手动输入或不同语言下的同一实体。 */
  var FAVORITES_KEY = "favorites";
  var STAR_PATHS = {
    on: "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z",
    off: "M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28z"
  };
  function starIcon(on) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "aop-star-icon");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", on ? STAR_PATHS.on : STAR_PATHS.off);
    path.setAttribute("fill", "currentColor");
    svg.append(path);
    return svg;
  }
  var FAVORITE_TYPES = {
    va: { keyword: "va", groups: ["默认分组"], inbox: "默认分组" },
    tag: { keyword: "tag", groups: ["默认分组"], inbox: "默认分组" },
    circle: { keyword: "circle", groups: ["默认分组"], inbox: "默认分组" }
  };
  var INBOX_NAMES = new Set(Object.values(MESSAGES).map((messages) => messages.inbox));
  function groupName(type, group) {
    return group === FAVORITE_TYPES[type].inbox ? tr("inbox") : group;
  }
  function favoriteNames(item) {
    return [...new Set([item.name, ...item.aliases || []].filter(Boolean))];
  }
  function sameFavorite(item, target) {
    if (typeof target !== "object" || target == null) return String(item.id) === String(target) || favoriteNames(item).includes(String(target));
    if (item.siteId != null && target.siteId != null) return String(item.siteId) === String(target.siteId);
    return String(item.id) === String(target.id) || favoriteNames(item).some((name) => favoriteNames(target).includes(name));
  }
  /*! 合并两台设备的同一关注时，“看过时的作品数”跟着较新的那次看过走。 */
  function takeNewerSeen(target, other) {
    if (!other || !Number.isSafeInteger(other.seenCount)) return target;
    if (!Number.isSafeInteger(target.seenCount) || (other.seenAt || 0) > (target.seenAt || 0)) {
      target.seenCount = other.seenCount;
      if (other.seenAt) target.seenAt = other.seenAt;
      else delete target.seenAt;
    }
    return target;
  }
  var favoritesStore = {
    listeners: new Set(),
    version: 0,
    all() {
      const data = storage.get(FAVORITES_KEY, {});
      let migrated = false;
      data.groups = data.groups || {};
      for (const [type, { groups, inbox }] of Object.entries(FAVORITE_TYPES)) {
        data[type] = data[type] || [];
        data.groups[type] = data.groups[type] || [...groups];
        if (data.groups[type].includes("未分组")) {
          data.groups[type] = [...new Set(data.groups[type].map((name) => name === "未分组" ? inbox : name))];
          for (const item of data[type]) if (item.group === "未分组") item.group = inbox;
          migrated = true;
        }
        if (!data.groups[type].includes(inbox)) data.groups[type].push(inbox);
        for (const item of data[type]) if (!data.groups[type].includes(item.group)) item.group = inbox;
      }
      if (migrated) storage.set(FAVORITES_KEY, data);
      return data;
    },
    groups(type) {
      return this.all().groups[type];
    },
    list(type) {
      return this.all()[type];
    },
    find(type, target) {
      return this.list(type).find((item) => sameFavorite(item, target));
    },
    has(type, target) {
      return !!this.find(type, target);
    },
    // 将旧的纯名称关注补全为网站实体，同时保留原分组和所有已知别名。
    reconcile(type, item) {
      const data = this.all();
      const matches = data[type].filter((entry) => sameFavorite(entry, item));
      if (!matches.length) return null;
      const first = matches[0];
      const siteId = item.siteId != null ? item.siteId : first.siteId;
      const merged = { ...first, ...siteId != null ? { siteId } : {}, aliases: [...new Set([...matches, item].flatMap(favoriteNames))].sort() };
      const next = data[type].filter((entry) => !matches.includes(entry) || entry === first).map((entry) => entry === first ? merged : entry);
      if (JSON.stringify(next) !== JSON.stringify(data[type])) {
        data[type] = next;
        this.save(data);
      }
      return merged;
    },
    add(type, item, { append = false } = {}) {
      if (this.has(type, item)) {
        this.reconcile(type, item);
        return;
      }
      const data = this.all();
      const group = data.groups[type].includes(item.group) ? item.group : FAVORITE_TYPES[type].inbox;
      data[type][append ? "push" : "unshift"]({ ...item, group, addedAt: Date.now() });
      this.save(data);
    },
    move(type, id, group, beforeId) {
      const data = this.all();
      const list = data[type];
      const index = list.findIndex((item2) => sameFavorite(item2, id));
      if (index < 0 || !data.groups[type].includes(group)) return;
      const [item] = list.splice(index, 1);
      item.group = group;
      const before = beforeId == null ? -1 : list.findIndex((x) => sameFavorite(x, beforeId));
      if (before >= 0) list.splice(before, 0, item);
      else list.push(item);
      this.save(data);
    },
    addGroup(type, name) {
      const data = this.all();
      name = name.trim();
      if (!name || data.groups[type].includes(name) || INBOX_NAMES.has(name)) return false;
      const groups = data.groups[type];
      const inboxAt = groups.indexOf(FAVORITE_TYPES[type].inbox);
      groups.splice(inboxAt < 0 ? groups.length : inboxAt, 0, name);
      this.save(data);
      return true;
    },
    renameGroup(type, from, to) {
      const data = this.all();
      to = to.trim();
      const groups = data.groups[type];
      if (!to || groups.includes(to) || INBOX_NAMES.has(to) || !groups.includes(from) || from === FAVORITE_TYPES[type].inbox) return false;
      groups[groups.indexOf(from)] = to;
      for (const item of data[type]) if (item.group === from) item.group = to;
      this.save(data);
      return true;
    },
    removeGroup(type, name) {
      const data = this.all();
      if (name === FAVORITE_TYPES[type].inbox) return;
      data.groups[type] = data.groups[type].filter((g) => g !== name);
      for (const item of data[type]) if (item.group === name) item.group = FAVORITE_TYPES[type].inbox;
      this.save(data);
    },
    clearGroup(type, group) {
      const data = this.all();
      data[type] = data[type].filter((item) => item.group !== group);
      this.save(data);
    },
    remove(type, id) {
      const data = this.all();
      data[type] = data[type].filter((item) => !sameFavorite(item, id));
      this.save(data);
    },
    toggle(type, item) {
      const existing = this.find(type, item);
      if (existing) this.remove(type, existing.id);
      else this.add(type, item);
      return this.has(type, item);
    },
    /*! counts: [[关注项, 当前作品数]]。没有基线的记下基线；作品数变少（网站下架）的把基线降下来，免得以后新作被抵掉。
     * 只改 seenCount，不动 seenAt，这样不算“看过”，也不会在合并时压过别的设备真正的“看过”。 */
    baseline(type, counts) {
      const data = this.all();
      let changed = false;
      for (const [target, count] of counts) {
        if (!Number.isSafeInteger(count) || count < 0) continue;
        const item = data[type].find((entry) => sameFavorite(entry, target));
        if (!item) continue;
        if (!Number.isSafeInteger(item.seenCount) || item.seenCount > count) {
          item.seenCount = count;
          changed = true;
        }
      }
      if (changed) this.save(data);
      return changed;
    },
    /*! 标为已看：把基线设成当前作品数。counts 同上。 */
    markSeen(type, counts, now = Date.now()) {
      const data = this.all();
      let changed = false;
      for (const [target, count] of counts) {
        if (!Number.isSafeInteger(count) || count < 0) continue;
        const item = data[type].find((entry) => sameFavorite(entry, target));
        if (!item || item.seenCount === count) continue;
        item.seenCount = count;
        item.seenAt = now;
        changed = true;
      }
      if (changed) this.save(data);
      return changed;
    },
    clear() {
      storage.remove(FAVORITES_KEY);
      storage.remove("favorites-tab");
      storage.remove("favorites-sort");
      storage.remove("directory-sort");
      this.version++;
      for (const fn of this.listeners) fn();
    },
    save(data) {
      storage.set(FAVORITES_KEY, data);
      this.version++;
      for (const fn of this.listeners) fn();
    },
    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }
  };
  function keywordRoute(type, name) {
    return { path: "/works", query: { keyword: `$${FAVORITE_TYPES[type].keyword}:${name}$` } };
  }
  /*! 历史按作品 workId 去重，保存该作品最后播放音轨的快照，最多保留 1000 部作品（1.3.4 以前是 200 部）；清除历史不删除进度。 */
  var HISTORY_KEY = "history";
  var HISTORY_LIMIT = 1e3;
  var historyStore = {
    deleteListeners: new Set(),
    all() {
      return storage.get(HISTORY_KEY, []);
    },
    /*! trackCount 是这部作品的音轨数（同一格式），用来显示“已听完 3/5 条”。播放队列只有一条时多半是单独加入的音轨，
     * 不能代表整部作品，这时沿用上一条记录里的数。 */
    touch(entry) {
      const all = this.all();
      const previous = all.find((item) => item.workId === entry.workId);
      const list = all.filter((item) => item.workId !== entry.workId);
      const next = { ...entry, updatedAt: Date.now() };
      delete next.trackCount;
      const count = entry.trackCount > 0 ? entry.trackCount : 0;
      const kept = previous && previous.trackCount > 0 ? previous.trackCount : 0;
      if (count > 1 || count === 1 && !kept) next.trackCount = count;
      else if (kept) next.trackCount = kept;
      list.unshift(next);
      storage.set(HISTORY_KEY, list.slice(0, HISTORY_LIMIT));
    },
    remove(workId) {
      storage.set(HISTORY_KEY, this.all().filter((item) => item.workId !== workId));
      for (const fn of this.deleteListeners) fn(workId);
    },
    clear() {
      storage.remove(HISTORY_KEY);
      for (const fn of this.deleteListeners) fn(null);
    },
    onDelete(fn) {
      this.deleteListeners.add(fn);
      return () => this.deleteListeners.delete(fn);
    }
  };
  /*! API 接入：优先采用网站配置，回退到当前域名的接口；目录、封面和历史续播共用此规则。 */
  var API_URLS = {
    latest: "https://api.asmr-200.com",
    original: "https://api.asmr.one",
    "mirror-100": "https://api.asmr-100.com",
    "mirror-200": "https://api.asmr-200.com",
    "mirror-300": "https://api.asmr-300.com"
  };
  var DEFAULT_API_BASE = API_URLS[SITE_API_KEYS[siteHost]];
  /*! 此处的已知地址校验同时限制 JWT 的发送目标，不能直接信任任意 baseURL。 */
  function getApiBase(vm) {
    const baseURL = vm.$axios && vm.$axios.defaults && vm.$axios.defaults.baseURL;
    if (typeof baseURL === "string" && Object.values(API_URLS).includes(baseURL.replace(/\/+$/, ""))) return baseURL.replace(/\/+$/, "");
    const ls = vm.$q && vm.$q.localStorage;
    const key = ls && ls.getItem("apiUrlKey");
    return Object.hasOwn(API_URLS, key) ? API_URLS[key] : DEFAULT_API_BASE;
  }
  async function apiGet(vm, path, { fresh = false } = {}) {
    const ls = vm.$q && vm.$q.localStorage;
    const token = ls && ls.getItem("jwt-token");
    const res = await fetch(`${getApiBase(vm)}/api/${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      redirect: "error",
      referrerPolicy: "no-referrer",
      ...fresh ? { cache: "no-store" } : {}
    });
    if (!res.ok) throw new Error(`API ${path} 返回 ${res.status}`);
    return res.json();
  }
  /*! 播放进度仓库：按音轨 hash 保存 {t: 秒, d: 总时长秒, title, updatedAt: 毫秒}，不负责删除历史。 */
  var PROGRESS_KEY = "progress";
  var SAVE_INTERVAL_MS = 5e3;
  var PROGRESS_LIMIT = 5e3;
  var END_MARGIN_SECONDS = 10;
  var titleKey = (title) => String(title || "").replace(/\.[^./\\]+$/, "").normalize("NFKC").trim().toLowerCase();
  var closeDuration = (a, b) => !a || !b || Math.abs(a - b) <= Math.max(1, Math.min(a, b) * 0.01);
  /*! 不同音频格式可能有不同 hash。同一作品内用去扩展名的标题和接近的时长识别同一音轨。
   * 旧记录没有标题时，仅接受唯一的时长匹配，避免把其他音轨的进度接过来。
   */
  function progressSiblings(all, track) {
    const workId = String(track.hash).split("/")[0];
    return siblingsAmong(Object.entries(all).filter(([hash]) => hash !== track.hash && hash.split("/")[0] === workId), track);
  }
  function siblingsAmong(candidates, track) {
    const base = titleKey(track.title);
    const byRecent = (entries) => entries.sort(([, a], [, b]) => (b.updatedAt || 0) - (a.updatedAt || 0)).map(([hash]) => hash);
    const named = candidates.filter(([, entry]) => entry.title && base && titleKey(entry.title) === base && closeDuration(entry.d, track.duration));
    if (named.length) return byRecent(named);
    const legacy = candidates.filter(([, entry]) => !entry.title && track.duration > 0 && entry.d > 0 && Math.abs(entry.d - track.duration) <= 1);
    return legacy.length === 1 ? byRecent(legacy) : [];
  }
  /*! 按作品分好的进度 key。同一份进度对象只分一次：作品页每秒刷新音轨提示时，
   * 不用为每条没有进度的音轨把全部（最多 5000 条）进度扫一遍。只给读完不再改的进度对象用。 */
  var progressWorkIndexCache = new WeakMap();
  function progressWorkIndex(all) {
    let index = progressWorkIndexCache.get(all);
    if (index) return index;
    index = new Map();
    for (const hash of Object.keys(all)) {
      const workId = hash.split("/")[0];
      const list = index.get(workId);
      if (list) list.push(hash);
      else index.set(workId, [hash]);
    }
    progressWorkIndexCache.set(all, index);
    return index;
  }
  /*! 查一条音轨的进度：先按 hash，没有再按同作品里同名、时长接近的另一种格式找（规则同 progressSiblings）。 */
  function findProgress(all, track) {
    if (all[track.hash]) return all[track.hash];
    const keys = progressWorkIndex(all).get(String(track.hash).split("/")[0]) || [];
    const [sibling] = siblingsAmong(keys.filter((hash) => hash !== track.hash && hash in all).map((hash) => [hash, all[hash]]), track);
    return sibling ? all[sibling] : void 0;
  }
  /*! 进度上限：播放历史里的作品全部保留；其余作品按更新时间只留最新的，总数不超过 PROGRESS_LIMIT。
   * 没超过上限时原样返回同一个对象，调用方可据此判断有没有删掉记录。 */
  function pruneProgress(progress, history = historyStore.all()) {
    const keys = Object.keys(progress || {});
    if (keys.length <= PROGRESS_LIMIT) return progress;
    const inHistory = new Set((Array.isArray(history) ? history : []).map((entry) => String(entry.workId)));
    const result = {};
    const others = [];
    for (const key of keys) {
      if (inHistory.has(key.split("/")[0])) result[key] = progress[key];
      else others.push(key);
    }
    others.sort((a, b) => (progress[b].updatedAt || 0) - (progress[a].updatedAt || 0));
    for (const key of others.slice(0, Math.max(0, PROGRESS_LIMIT - Object.keys(result).length))) result[key] = progress[key];
    return result;
  }
  /*! 开了多设备同步时，本机不按上限删进度：本机的播放历史可能还没收到别的设备刚听过的作品，
   * 按它删会误删那些作品的旧进度，删除还会经同步传到其他设备。这时只在同步合并时按合并后的历史清理。 */
  function prunesLocally() {
    return typeof syncFeature === "undefined" || !syncFeature.enabled();
  }
  /*! 合并时：历史显示某音轨已听完，而另一台设备上这条进度更旧、还停在中间，就改成“已听完”标记（t 等于时长），
   * 不再整条删除，这样作品页的“已听完”不会因同步而消失；已经是听完标记的保持不变。 */
  function markFinishedProgress(history, progress) {
    for (const entry of history) {
      const saved = progress[entry.trackHash];
      if (!saved || !isFinished(entry.t, entry.d) || entry.updatedAt < (saved.updatedAt || 0)) continue;
      const d = saved.d || entry.d;
      if (isFinished(saved.t, d)) continue;
      progress[entry.trackHash] = { t: d, d, ...saved.title || entry.trackTitle ? { title: saved.title || entry.trackTitle } : {}, updatedAt: entry.updatedAt };
    }
    return progress;
  }
  var progressStore = {
    listeners: new Set(),
    clearListeners: new Set(),
    all() {
      return storage.get(PROGRESS_KEY, {});
    },
    get(hash) {
      return this.all()[hash];
    },
    find(track) {
      return findProgress(this.all(), track);
    },
    save(hash, t, d, title) {
      const all = this.all();
      for (const sibling of progressSiblings(all, { hash, title, duration: d })) delete all[sibling];
      all[hash] = { t, d, ...title ? { title } : {}, updatedAt: Date.now() };
      storage.set(PROGRESS_KEY, prunesLocally() ? pruneProgress(all) : all);
      this.changed();
    },
    clear(hash, title, d) {
      const all = this.all();
      const keys = [hash, ...progressSiblings(all, { hash, title, duration: d })].filter((key) => key in all);
      if (!keys.length) return false;
      for (const key of keys) delete all[key];
      storage.set(PROGRESS_KEY, all);
      this.changed();
      return true;
    },
    /*! 按上限清理一次；有删除才写入。开了同步时不在本机清理，交给同步合并。 */
    prune() {
      if (!prunesLocally()) return false;
      const all = this.all();
      const next = pruneProgress(all);
      if (next === all) return false;
      storage.set(PROGRESS_KEY, next);
      this.changed();
      return true;
    },
    clearAll() {
      storage.remove(PROGRESS_KEY);
      for (const fn of this.clearListeners) fn();
      this.changed();
    },
    onClear(fn) {
      this.clearListeners.add(fn);
      return () => this.clearListeners.delete(fn);
    },
    version: 0,
    changed() {
      this.version++;
      for (const fn of this.listeners) fn();
    },
    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }
  };
  function isFinished(t, d) {
    return d > 0 && t >= d - Math.min(END_MARGIN_SECONDS, d * 0.05);
  }
  /*! 网站播放器状态适配：队列读取、作品标识和目录展开集中在这里。 */
  function currentTrack(state) {
    const player = state.AudioPlayer;
    if (!player || !Array.isArray(player.queue)) return null;
    const track = player.queue[player.queueIndex];
    return track && track.hash ? track : null;
  }
  function trackWorkInfo(track) {
    const work = track.work || {};
    const workId = Number(work.id || String(track.hash).split("/")[0]);
    const sourceId = work.source_id || `RJ${String(workId).padStart(workId >= 1e6 ? 8 : 6, "0")}`;
    return { workId, sourceId, workTitle: track.workTitle || sourceId };
  }
  /*! 队列里同一作品的音轨数；同一音轨的不同格式按标题只算一条。 */
  function queueTrackCount(state, track) {
    const queue = state && state.AudioPlayer && state.AudioPlayer.queue;
    if (!Array.isArray(queue) || !track) return 0;
    const { workId } = trackWorkInfo(track);
    return new Set(queue.filter((item) => item && item.hash && trackWorkInfo(item).workId === workId).map((item) => titleKey(item.title) || item.hash)).size;
  }
  /*! 按文件夹分组的音频：每个文件夹自己的音频一组（通常一个文件夹是一种格式），不含子文件夹里的。 */
  function audioFolders(tree, folders = []) {
    const here = (tree || []).filter((node) => node && node.type === "audio" && node.hash);
    if (here.length) folders.push(here);
    for (const node of tree || []) if (node && node.type === "folder") audioFolders(node.children, folders);
    return folders;
  }
  function trackDone(file, all = progressStore.all()) {
    const saved = findProgress(all, { hash: file.hash, title: file.title, duration: file.duration });
    return !!saved && isFinished(saved.t, saved.d || file.duration);
  }
  /*! 续播从哪条开始：上次那条没听完就接着它；听完了就放它后面第一条没听完的，后面都听完了就从头找；
   * 整部都听完了从第一条重新放。返回 { files, index }，files 是那条音轨所在文件夹的音频。 */
  function pickResumeTrack(tree, entry) {
    const folders = audioFolders(tree);
    const base = titleKey(entry.trackTitle);
    let files = folders.find((list) => list.some((file) => file.hash === entry.trackHash));
    let index = files ? files.findIndex((file) => file.hash === entry.trackHash) : -1;
    if (index < 0 && base) {
      files = folders.find((list) => list.some((file) => titleKey(file.title) === base));
      index = files ? files.findIndex((file) => titleKey(file.title) === base) : -1;
    }
    /*! 播放进度关着时不接着放：从这部作品的第一条音轨 0:00 开始。还用上次听的那个文件夹（比如同一语言版本），找不到就用第一个文件夹。 */
    /*! 进度被清掉的作品（历史里没有位置、也没有听完的音轨）同样从第一条开始。 */
    const cleared = entry.hasPosition === false && !workListenState(entry).done;
    if (!featureToggles.enabled("progress") || cleared) {
      const list = index >= 0 ? files : folders.find((item) => item.length);
      return list ? { files: list, index: 0 } : null;
    }
    if (index < 0) return null;
    if (!isFinished(entry.t, entry.d)) return { files, index };
    const all = progressStore.all();
    const after = files.findIndex((file, i) => i > index && !trackDone(file, all));
    if (after >= 0) return { files, index: after };
    const first = files.findIndex((file) => !trackDone(file, all));
    return { files, index: first >= 0 ? first : 0 };
  }
  function playbackFiles(tree, audio = [], lyrics = []) {
    for (const node of tree || []) {
      if (node.type === "folder") playbackFiles(node.children, audio, lyrics);
      else if (node.type === "audio") audio.push({ ...node, availableLyrics: [], selectedLyricIndex: -1 });
      else if (node.type === "text" && /\.(lrc|vtt|srt|ass)$/i.test(node.title || "")) {
        lyrics.push({ ...node, content: typeof node.content === "string" ? node.content : "" });
      }
    }
    return { audio, lyrics };
  }
  /*! 异步续播请求的失效标记：切歌、清除或新的续播请求会递增，旧请求返回后不得覆盖新队列。 */
  var resumeState = { requestId: 0 };
  /*! 从历史恢复作品队列；真正的进度跳转由 progressFeature 在收到时长后执行。 */
  async function resumeFromHistory(vm, entry) {
    const requestId = ++resumeState.requestId;
    try {
      const tree = await apiGet(vm, `tracks/${entry.workId}?v=2`);
      if (requestId !== resumeState.requestId) return;
      const { lyrics } = playbackFiles(tree);
      const picked = pickResumeTrack(tree, entry);
      if (!picked) throw new Error("作品里找不到这条音轨");
      const { index } = picked;
      const audio = picked.files.map((node) => ({ workTitle: entry.workTitle, ...node, availableLyrics: [], selectedLyricIndex: -1 }));
      if (lyrics.length && !vm.$store._actions?.["AudioPlayer/pushMultiLyricToQueue"]) {
        throw new Error("网站的字幕匹配接口不可用");
      }
      if (vm.$store._mutations && vm.$store._mutations["AudioPlayer/LOAD_PLAYER"]) vm.$store.commit("AudioPlayer/LOAD_PLAYER");
      vm.$store.commit("AudioPlayer/SET_QUEUE", { queue: audio, index, resetPlaying: true });
      if (lyrics.length) {
        try {
          await vm.$store.dispatch("AudioPlayer/pushMultiLyricToQueue", { lyrics });
        } catch (err) {
          console.error(LOG_PREFIX, err);
          if (vm.$store.state.AudioPlayer.queue === audio) notify(vm, tr("subtitleMatchFailed"));
        }
      }
    } catch (err) {
      if (requestId !== resumeState.requestId) return;
      console.error(LOG_PREFIX, err);
      notify(vm, tr("resumeFailed"));
      vm.$router.push(`/work/${entry.sourceId}`).catch(() => {
      });
    }
  }
  /*! 网站导航适配：复用原站侧栏样式，在现有 layout 下注册脚本页面，避免丢失播放器和导航框架。 */
  /*! 侧栏条目上的小标记：badge() 返回 null（不显示）或 { text, title, tone }，text 为空时显示成一个小圆点。
   * 数据变了调用 refreshNavBadges() 让所有条目重算。 */
  var navBadgeRefreshers = new Set();
  function refreshNavBadges() {
    for (const fn of navBadgeRefreshers) {
      try {
        fn();
      } catch (err) {
        console.error(LOG_PREFIX, "侧栏标记", err);
      }
    }
  }
  function addNavItem({ id, label, iconSvg, href = null, onClick, isActive = () => false, onInsert = () => {
  }, after = "/playlists", badge = null }) {
    const doc = pageWindow.document;
    const selectors = [].concat(after).map((a) => a.startsWith("/") ? `a[href$="${a}"]` : a);
    const build = (template) => {
      const item = doc.createElement(href ? "a" : "button");
      for (const { name, value } of template.attributes) {
        if (!["href", "role", "tabindex", "type", "id", "aria-current", "aria-disabled"].includes(name)) item.setAttribute(name, value);
      }
      for (const child of template.childNodes) item.append(child.cloneNode(true));
      item.setAttribute("data-aop-nav", id);
      if (href) item.setAttribute("href", href);
      else {
        item.setAttribute("type", "button");
        Object.assign(item.style, { border: "0", width: "100%", background: "transparent", color: "inherit", textAlign: "inherit" });
      }
      for (const child of item.querySelectorAll("[tabindex]")) child.removeAttribute("tabindex");
      item.style.cursor = "pointer";
      for (const node of [item, ...item.querySelectorAll("*")]) {
        for (const cls of [...node.classList]) if (/active/.test(cls)) node.classList.remove(cls);
      }
      for (const cls of activeClasses) item.classList.remove(cls);
      const icon = item.querySelector(".q-icon");
      if (icon) {
        icon.removeAttribute("data-aop-native-icon");
        icon.innerHTML = iconSvg;
      }
      setLabel(item);
      item.addEventListener("click", (event) => {
        if (href && (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }, true);
      item.addEventListener("keydown", (event) => {
        if (["Enter", " "].includes(event.key)) event.stopPropagation();
      }, true);
      return item;
    };
    const setLabel = (item) => {
      const icon = item.querySelector(".q-icon");
      const name = label();
      if (item.title !== name) item.title = name;
      if (item.getAttribute("aria-label") !== name) item.setAttribute("aria-label", name);
      const walker = doc.createTreeWalker(item, 4);
      let replaced = false;
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.nodeValue.trim() || icon && icon.contains(text) || text.parentElement?.closest(".aop-nav-badge")) continue;
        const value = replaced ? "" : name;
        if (text.nodeValue !== value) text.nodeValue = value;
        replaced = true;
      }
    };
    const FALLBACK_ACTIVE = ["q-router-link--active", "q-router-link--exact-active", "text-deep-purple", "text-weight-medium"];
    const isLinkActive = (a) => [...a.classList].some((cls) => /^q-router-link--(exact-)?active$/.test(cls));
    let activeClasses = new Set(FALLBACK_ACTIVE);
    let learned = false;
    const learnActiveClasses = () => {
      if (learned) return;
      const links = [...doc.querySelectorAll("a.q-item")].filter((a) => !a.hasAttribute("data-aop-nav"));
      const active = links.find(isLinkActive);
      const inactive = links.find((a) => !isLinkActive(a));
      if (!active || !inactive) return;
      activeClasses = new Set([...active.classList].filter((cls) => !inactive.classList.contains(cls)));
      learned = true;
    };
    const syncActive = (item) => {
      learnActiveClasses();
      const active = isActive();
      if (active) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
      for (const cls of FALLBACK_ACTIVE) if (!activeClasses.has(cls)) item.classList.remove(cls);
      for (const cls of activeClasses) item.classList.toggle(cls, active);
    };
    const syncBadge = (item) => {
      if (!badge) return;
      const value = badge();
      const host = item.querySelector(".q-icon")?.parentElement || item;
      let node = item.querySelector(".aop-nav-badge");
      if (!value) {
        if (node) node.remove();
        item.setAttribute("aria-label", label());
        return;
      }
      if (!node || node.parentElement !== host) {
        if (node) node.remove();
        node = el("span", { class: "aop-nav-badge" });
        host.classList.add("aop-nav-badge-host");
        host.append(node);
      }
      const text = value.text || "";
      if (node.textContent !== text) node.textContent = text;
      node.classList.toggle("aop-nav-badge-dot", !text);
      node.dataset.tone = value.tone || "info";
      const name = value.title ? `${label()} (${value.title})` : label();
      if (item.title !== name) item.title = name;
      if (item.getAttribute("aria-label") !== name) item.setAttribute("aria-label", name);
    };
    const ensure = () => {
      const existing = doc.querySelector(`[data-aop-nav="${id}"]`);
      if (existing) {
        syncActive(existing);
        setLabel(existing);
        syncBadge(existing);
        return true;
      }
      const anchor = selectors.map((sel) => doc.querySelector(sel)).find(Boolean);
      if (!anchor) return false;
      const template = anchor.closest(".q-item") || anchor;
      const item = build(template);
      syncActive(item);
      template.after(item);
      syncBadge(item);
      onInsert(item);
      return true;
    };
    if (badge) navBadgeRefreshers.add(ensure);
    const found = ensure();
    onLocaleChange(ensure);
    let scheduled = false;
    new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      pageWindow.requestAnimationFrame(() => {
        scheduled = false;
        ensure();
      });
    }).observe(doc.body, { childList: true, subtree: true });
    return found;
  }
  var ICONS = {
    data: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 3C7.58 3 4 4.79 4 7s3.58 4 8 4 8-1.79 8-4-3.58-4-8-4zM4 10v4c0 2.21 3.58 4 8 4s8-1.79 8-4v-4c-1.72 1.4-4.65 2-8 2s-6.28-.6-8-2zm0 7v2c0 2.21 3.58 4 8 4s8-1.79 8-4v-2c-1.72 1.4-4.65 2-8 2s-6.28-.6-8-2z"/></svg>',
    star: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>',
    history: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"/></svg>'
  };
  function addPage(vm, { path, title, renderInto }) {
    const router = vm.$router;
    if (!router || typeof router.addRoute !== "function" || typeof router.getRoutes !== "function") return false;
    const sibling = router.getRoutes().find((record) => record.path === "/works");
    const layout = sibling && sibling.parent;
    if (!layout || !layout.components || !layout.components.default) return false;
    const page = {
      name: `Aop${path.replace(/\W/g, "")}Page`,
      render(h) {
        return h("div", { class: "aop-page" });
      },
      mounted() {
        this.previousTitle = pageWindow.document.title;
        pageWindow.document.title = title();
        this.stopLocale = onLocaleChange(() => {
          pageWindow.document.title = title();
        });
        this.cleanup = renderInto(this.$el);
      },
      beforeDestroy() {
        this.stopLocale();
        pageWindow.document.title = this.previousTitle;
        if (typeof this.cleanup === "function") this.cleanup();
      }
    };
    router.addRoute({
      path: layout.path || "/",
      component: layout.components.default,
      meta: layout.meta,
      children: [{ path: path.replace(/^\//, ""), component: page, meta: layout.meta }]
    });
    const rematch = () => {
      const loc = pageWindow.location;
      const current = router.currentRoute;
      if (loc.pathname !== path || !current.matched.some((record) => record.path === "*")) return;
      router.replace({ path, query: current.query, hash: current.hash }).catch(() => {
      });
    };
    if (typeof router.onReady === "function") router.onReady(rematch);
    else rematch();
    return true;
  }
  /*! 历史页面与实时进度展示。页面销毁时解除 Vuex/语言订阅，避免反复进入后重复监听。 */
  var HISTORY_PATH = "/history";
  /*! 历史最多 1000 部，一次只画一批，往下点“显示更多”再画下一批，手机上也不卡。 */
  var HISTORY_PAGE_SIZE = 100;
  var LIVE_MUTATIONS = [
    "AudioPlayer/SET_CURRENT_TIME",
    "AudioPlayer/SET_DURATION",
    "AudioPlayer/ON_PLAY",
    "AudioPlayer/ON_PAUSE",
    "AudioPlayer/SET_TRACK",
    "AudioPlayer/SET_QUEUE"
  ];
  var historyView = {
    mount(vm) {
      GM_addStyle(`
      .aop-fab { position: fixed; top: 9px; left: 50%; transform: translateX(-50%); z-index: 9999;
        border: 1px solid rgba(255,255,255,.7); border-radius: 16px; padding: 4px 14px;
        background: rgba(255,255,255,.15); color: #fff; font-size: 14px; cursor: pointer; }
      .aop-panel { position: fixed; top: 56px; left: 50%; transform: translateX(-50%); z-index: 9999; width: 480px; max-width: calc(100vw - 32px);
        max-height: 70vh; overflow-y: auto; background: #fff; color: #222; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,.35); }

    `);
      this.vm = vm;
      this.panel = null;
      const hasPage = addPage(vm, { path: HISTORY_PATH, title: () => `${tr("history")} - ASMR Online`, renderInto: (container) => this.mountLive(container) });
      const open = hasPage ? () => vm.$router.push(HISTORY_PATH).catch(() => {
      }) : () => this.togglePanel();
      const inNav = addNavItem({
        id: "history",
        label: () => tr("history"),
        iconSvg: ICONS.history,
        href: hasPage ? HISTORY_PATH : null,
        onClick: open,
        isActive: () => vm.$route && vm.$route.path === HISTORY_PATH,
        after: ['[data-aop-nav="favorites"]', "/playlists"],
        onInsert: () => {
          const fab = pageWindow.document.querySelector(".aop-fab");
          if (fab) fab.remove();
        }
      });
      if (!inNav) {
        setTimeout(() => {
          if (!pageWindow.document.querySelector('[data-aop-nav="history"]')) {
            const fab = el("button", { class: "aop-fab", onclick: open }, tr("history"));
            onLocaleChange(() => {
              fab.textContent = tr("history");
            });
            pageWindow.document.body.append(fab);
          }
        }, 5e3);
      }
      if (typeof GM_registerMenuCommand === "function") GM_registerMenuCommand(tr("history"), open);
    },
    togglePanel() {
      if (this.panel) {
        this.panelCleanup();
        this.panel.remove();
        this.panel = null;
      } else {
        this.panel = el("div", { class: "aop-panel aop-page" });
        this.panelCleanup = this.mountLive(this.panel);
        pageWindow.document.body.append(this.panel);
      }
    },
    mountLive(container) {
      this.container = container;
      this.shown = HISTORY_PAGE_SIZE;
      this.renderInto(container);
      const stopLocale = onLocaleChange(() => this.renderInto(container));
      let lastRenderAt = 0;
      const stop = this.vm.$store.subscribe((mutation, state) => {
        if (!LIVE_MUTATIONS.includes(mutation.type)) return;
        const track = currentTrack(state);
        if (!track) return;
        const player = state.AudioPlayer;
        const { workId } = trackWorkInfo(track);
        const first = container.querySelector(".aop-row");
        const row = container.querySelector(`.aop-row[data-work-id="${workId}"]`);
        if (!row || row !== first) {
          const saved = historyStore.all()[0];
          if (saved && saved.workId === workId && (mutation.type !== "AudioPlayer/SET_CURRENT_TIME" || Date.now() - lastRenderAt > 1e3)) {
            lastRenderAt = Date.now();
            this.renderInto(container);
          }
          return;
        }
        /*! 刚清掉进度的作品又开始播时，这一行还是“没有进度”的样子，重画一次让进度条、按钮一起出来。 */
        if (featureToggles.enabled("progress") && !row.querySelector(".aop-progress") && player.currentTime > 0) {
          if (Date.now() - lastRenderAt > 1e3) {
            lastRenderAt = Date.now();
            this.renderInto(container);
          }
          return;
        }
        this.patchRow(row, { trackTitle: track.title || "", t: player.currentTime, d: player.duration, playing: player.playing });
      });
      return () => {
        stop();
        stopLocale();
        if (this.container === container) this.container = null;
      };
    },
    patchRow(row, { trackTitle, t, d, playing }) {
      const finished = isFinished(t, d);
      const trackNode = row.querySelector(".aop-track");
      if (trackNode) {
        trackNode.textContent = tr("trackLine", playing, trackTitle);
        trackNode.title = trackTitle;
      }
      const fill = row.querySelector(".aop-fill");
      if (fill) fill.style.width = `${finished ? 100 : d ? Math.min(100, t / d * 100) : 0}%`;
      const time = row.querySelector(".aop-time");
      if (time) time.textContent = finished ? tr("finished") : d ? `${formatTime(t)} / ${formatTime(d)}` : formatTime(t);
      row.querySelector(".aop-when").textContent = `${row.dataset.sourceId} · ${playing ? tr("nowPlaying") : formatAgo(Date.now())}`;
      /*! 按钮文字和“已听完几条”只在这条听完/没听完切换时重算，播放中每秒好几次的时间更新不用每次读存储。 */
      const flag = `${trackTitle}|${finished}`;
      if (row.dataset.doneFlag !== flag && featureToggles.enabled("progress") && row.querySelector(".aop-progress")) {
        row.dataset.doneFlag = flag;
        const workId = Number(row.dataset.workId);
        const saved = historyStore.all().find((item) => item.workId === workId);
        const entry = { ...saved, workId, t, d };
        const state = workListenState(entry);
        row.querySelector(".aop-resume").textContent = resumeLabel(resumeKind(entry, state));
        const doneNode = row.querySelector(".aop-done");
        if (doneNode) doneNode.textContent = workDoneText(state);
      }
    },
    groupLabel(timestamp) {
      const day = (t) => new Date(t).toDateString();
      const now = Date.now();
      if (day(timestamp) === day(now)) return tr("today");
      if (day(timestamp) === day(now - 864e5)) return tr("yesterday");
      return tr("earlier");
    },
    renderInto(container) {
      const vm = this.vm;
      const rerender = () => this.renderInto(container);
      const openWork = (entry) => vm.$router.push(`/work/${entry.sourceId}`);
      const entries = historyStore.all();
      const shown = Math.max(HISTORY_PAGE_SIZE, this.shown || 0);
      const visible = entries.slice(0, shown);
      const all = progressStore.all();
      const progressOn = featureToggles.enabled("progress");
      const playingTrack = currentTrack(vm.$store.state);
      const player = vm.$store.state.AudioPlayer;
      const playingWorkId = playingTrack ? trackWorkInfo(playingTrack).workId : null;
      const row = (stored) => {
        let entry = withSavedPosition(stored, all);
        /*! 正在放的这部作品用播放器里的实时位置，免得还没存进去时显示成“没有进度”。 */
        if (progressOn && entry.workId === playingWorkId && player.currentTime > 0) {
          entry = { ...entry, trackHash: playingTrack.hash, trackTitle: playingTrack.title || entry.trackTitle, t: player.currentTime, d: Number.isFinite(player.duration) ? player.duration : entry.d, hasPosition: true };
        }
        const finished = isFinished(entry.t, entry.d);
        const state = workListenState(entry, all);
        const percent = entry.d ? Math.min(100, entry.t / entry.d * 100) : 0;
        /*! 没有进度（播放进度关着，或这部作品的进度被清掉）时不显示进度条、时间和已听完几条，按钮就是从头播放。 */
        const withProgress = progressOn && (entry.hasPosition || state.done > 0);
        return el("div", { class: "aop-row", "data-work-id": String(entry.workId), "data-source-id": entry.sourceId }, [
          el("img", { class: "aop-cover", src: `${getApiBase(vm)}/api/cover/${entry.workId}.jpg?type=240x240`, loading: "lazy", onclick: () => openWork(entry) }),
          el("div", { class: "aop-info" }, [
            el("div", { class: "aop-title", title: entry.workTitle, onclick: () => openWork(entry) }, entry.workTitle),
            el("div", { class: "aop-sub aop-when" }, `${entry.sourceId} · ${formatAgo(entry.updatedAt)}`),
            /*! 「上次听到」也是进度的一部分：没有进度时（进度关着或被清掉）不显示。 */
            withProgress ? el("div", { class: "aop-sub aop-track", title: entry.trackTitle }, tr("trackLine", false, entry.trackTitle)) : null,
            /*! 播放进度关掉时不记进度、也不会接着放，历史页就不显示进度条、时间和「已听完几条」，按钮只是从头播放。 */
            withProgress ? el("div", { class: "aop-progress" }, [
              el("div", { class: "aop-bar" }, el("div", { class: "aop-fill", style: `width: ${finished ? 100 : percent}%` })),
              el("span", { class: "aop-time" }, finished ? tr("finished") : entry.d ? `${formatTime(entry.t)} / ${formatTime(entry.d)}` : formatTime(entry.t))
            ]) : null,
            withProgress ? el("div", { class: "aop-sub aop-done" }, workDoneText(state)) : null
          ]),
          el("div", { class: "aop-actions" }, [
            el("button", { class: "aop-btn aop-resume", onclick: () => resumeWork(vm, entry.workId) }, withProgress ? resumeLabel(resumeKind(entry, state)) : tr("historyPlay")),
            el("button", { class: "aop-btn aop-flat", title: tr("removeFromHistory"), onclick: async () => {
              if (!await uiConfirm(tr("confirmRemoveHistory"), { ok: tr("remove"), danger: true })) return;
              historyStore.remove(entry.workId);
              rerender();
            } }, tr("remove"))
          ])
        ]);
      };
      const body = [];
      let currentGroup = null;
      let card = null;
      for (const entry of visible) {
        const label = this.groupLabel(entry.updatedAt);
        if (label !== currentGroup) {
          currentGroup = label;
          card = el("div", { class: "aop-card" });
          body.push(el("div", { class: "aop-date-group" }, label), card);
        }
        card.append(row(entry));
      }
      container.replaceChildren(
        el("div", { class: "aop-head" }, [
          el("h1", {}, tr("history")),
          el("span", { class: "aop-count" }, tr("workCount", entries.length)),
          el("span", { class: "aop-spacer" }),
          entries.length ? el("button", { class: "aop-btn aop-flat", onclick: async () => {
            if (await uiConfirm(tr("confirmClearHistory"), { ok: tr("clearHistory"), danger: true })) {
              historyStore.clear();
              rerender();
            }
          } }, tr("clearHistory")) : null,
          this.panel ? el("button", { class: "aop-btn aop-flat", onclick: () => this.togglePanel() }, tr("close")) : null
        ]),
        ...body.length ? body : [el("div", { class: "aop-card" }, el("div", { class: "aop-empty" }, tr("historyEmpty")))],
        ...entries.length > visible.length ? [el("button", { class: "aop-btn aop-flat aop-history-more", "data-aop-history-more": "", onclick: () => {
          this.shown = shown + HISTORY_PAGE_SIZE;
          rerender();
        } }, tr("historyMore", Math.min(HISTORY_PAGE_SIZE, entries.length - visible.length), entries.length - visible.length))] : []
      );
    }
  };
  /*! 进度清除的用户操作层：负责确认、当前音轨重置和格式关联清除，不删除历史或关注。 */
  var progressActions = {
    matchesCurrent(vm, file) {
      const player = vm.$store.state.AudioPlayer;
      const track = currentTrack(vm.$store.state);
      if (!track) return false;
      if (track.hash === file.hash) return true;
      return progressSiblings({ [track.hash]: { title: track.title, d: player.duration || track.duration || 0, updatedAt: 0 } }, file).includes(track.hash);
    },
    async clearTrack(vm, file) {
      if (!file?.hash) return;
      const notice = this.matchesCurrent(vm, file) ? `

${tr("resetCurrentNotice")}` : "";
      if (!await uiConfirm(tr("confirmClearTrackProgress") + notice, { ok: tr("clearTrackProgressButton"), danger: true })) return;
      const reset = progressFeature.resetCurrent(file);
      const changed = progressStore.clear(file.hash, file.title, file.duration);
      if (reset && !changed) progressStore.changed();
    },
    async clearAll(vm) {
      const notice = currentTrack(vm.$store.state) ? `

${tr("resetCurrentNotice")}` : "";
      if (!await uiConfirm(tr("confirmClearProgress") + notice, { ok: tr("clearProgress"), danger: true })) return;
      progressStore.clearAll();
    },
    trackButton(vm, file) {
      const button = el("button", {
        type: "button",
        class: "aop-track-clear",
        onclick: (event) => {
          event.stopPropagation();
          this.clearTrack(vm, button.aopFile);
        },
        oncontextmenu: (event) => event.stopPropagation(),
        onkeydown: (event) => event.stopPropagation()
      });
      this.updateTrackButton(button, file);
      return button;
    },
    updateTrackButton(button, file) {
      button.aopFile = file;
      const label = `${tr("clearTrackProgress")}：${file.title || file.hash}`;
      if (button.getAttribute("aria-label") !== label) {
        button.setAttribute("aria-label", label);
        button.title = label;
      }
      const text = tr("clearTrackProgressButton");
      if (button.textContent !== text) button.textContent = text;
    }
  };
  /*! 网站 AudioElement 适配：定位原生播放器，并抑制清除进度后由 canplay 引起的自动播放。 */
  var guardedComponents = new WeakSet();
  function findAudioComponent(vm) {
    const nodes = [vm.$root || vm], seen = new Set();
    while (nodes.length) {
      const component = nodes.pop();
      if (!component || seen.has(component) || component._isDestroyed) continue;
      seen.add(component);
      if (component.$options?.name === "AudioElement") return component;
      nodes.push(...component.$children || []);
    }
    return null;
  }
  function guardResetAutoplay(component, shouldStayPaused) {
    if (!component || guardedComponents.has(component) || typeof component.onCanplay !== "function") return;
    const onCanplay = component.onCanplay;
    component.onCanplay = function(...args) {
      if (!shouldStayPaused() || !this.player) return onCanplay.apply(this, args);
      /*! 网站 onCanplay 会主动调用 player.play()。只在这次同步回调内屏蔽 play，
       * 保留原回调的时长、媒体信息更新，并在 finally 中恢复，避免阻断之后的手动播放。
       * 若网站将播放改成异步调用，需要重新检查这段拦截。
       */
      const player = this.player, play = player.play;
      player.play = () => Promise.resolve();
      try {
        return onCanplay.apply(this, args);
      } finally {
        player.play = play;
      }
    };
    guardedComponents.add(component);
  }
  /*! 字幕适配：补载所选字幕、识别文本编码，并在续播/跳转后同步网站的 LRC 解析器。 */
  function decodeSubtitle(bytes, charset) {
    const decode = (encoding) => {
      try {
        return new TextDecoder(encoding, { fatal: true }).decode(bytes);
      } catch (err) {
        return null;
      }
    };
    if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    if (charset) return new TextDecoder(charset, { fatal: true }).decode(bytes);
    const utf8 = decode("utf-8");
    if (utf8 != null) return utf8;
    const sjis = decode("shift_jis");
    if (sjis != null && !/[\uFF61-\uFF9F]/.test(sjis)) return sjis;
    const gb = decode("gb18030");
    if (gb != null) return gb;
    if (sjis != null) return sjis;
    throw new Error("无法识别字幕编码");
  }
  function createSubtitleSync(vm) {
    let component = null, parser = null, content = null, hash = null, time = null;
    let scheduled = false, force = false;
    let pending = null, failed = null;
    const loadSelected = (retry) => {
      const store = vm.$store, state = store.state;
      const queue = state.AudioPlayer.queue, index = state.AudioPlayer.queueIndex;
      const track = queue[index], lyricIndex = track?.selectedLyricIndex;
      const lyric = track?.availableLyrics?.[lyricIndex];
      if (pending && (pending.track !== track || pending.lyric !== lyric || state.Settings?.enableSubtitle === false)) {
        pending.controller.abort();
        pending = null;
      }
      if (state.Settings?.enableSubtitle === false || !lyric || lyric.content || !lyric.mediaDownloadUrl || pending) return;
      if (failed === lyric && !retry) return;
      const controller = new AbortController();
      const request = { track, lyric, controller };
      pending = request;
      (async () => {
        try {
          const url = new URL(lyric.mediaDownloadUrl);
          if (url.protocol !== "https:" || url.username || url.password) throw new Error("不支持的字幕地址");
          const response = await fetch(url.href, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: controller.signal });
          if (!response.ok) throw new Error("字幕请求失败");
          const buffer = await response.arrayBuffer(), bytes = new Uint8Array(buffer);
          const charset = response.headers?.get("content-type")?.match(/charset\s*=\s*["']?([^;\s"']+)/i)?.[1];
          const text = decodeSubtitle(bytes, charset);
          if (controller.signal.aborted || state.Settings?.enableSubtitle === false || !text || state.AudioPlayer.queue !== queue || queue[index] !== track || state.AudioPlayer.queueIndex !== index || track.availableLyrics?.[lyricIndex] !== lyric || track.selectedLyricIndex !== lyricIndex) return;
          store.commit("AudioPlayer/SET_LYRIC_CONTENT", { content: text, forQueueIndex: index, forSelectedLyricIndex: lyricIndex });
          failed = null;
        } catch (err) {
          if (controller.signal.aborted) return;
          const firstFailure = failed !== lyric;
          failed = lyric;
          console.error(LOG_PREFIX, "字幕正文加载失败");
          if (firstFailure && currentTrack(state) === track) notify(vm, tr("subtitleLoadFailed"));
        } finally {
          if (pending === request) pending = null;
        }
      })();
    };
    const find = () => {
      if (component && !component._isDestroyed) return component;
      const nodes = [vm.$root || vm], seen = new Set();
      while (nodes.length) {
        const node = nodes.pop();
        if (!node || seen.has(node) || node._isDestroyed) continue;
        seen.add(node);
        if (node.$options?.name === "AudioElement") return component = node;
        nodes.push(...node.$children || []);
      }
      return null;
    };
    /*! 网站的字幕条有自己的计时器，音频在缓冲、卡住时它照样往下走。
     * 所以音频没在真正前进（暂停、跳转中、数据不够、报错）时先让字幕停下，音频动起来后再按 audio 的时间对齐。 */
    let held = false, barMismatch = 0, barFixes = 0, barFixedAt = 0;
    setInterval(() => {
      try {
        const audio = find(), lrc = audio?.lrcObj;
        if (!lrc || !content || typeof audio.updateLyricPos !== "function") return;
        const media = findMedia(vm);
        if (!media) return;
        const moving = !media.paused && !media.seeking && !media.error && media.readyState >= 3;
        if (!moving) {
          if (!held) {
            held = true;
            const stop = typeof lrc.pause === "function" ? lrc.pause : lrc.stop;
            if (typeof stop === "function") stop.call(lrc);
          }
          return;
        }
        if (held) {
          held = false;
          audio.updateLyricPos(media.currentTime);
          time = media.currentTime;
          barMismatch = 0;
          return;
        }
        /*! 字幕条显示的句子和 audio 时间对应的句子连续 1 秒对不上，就按 audio 时间重新对齐一次。
         * 对齐三次还对不上（比如字幕条的写法和字幕文件不同），这条字幕就不再管，换音轨或换字幕后重新开始。 */
        const shown = typeof marksFeature !== "undefined" ? marksFeature.barMatches(media.currentTime) : null;
        if (shown === true) {
          barMismatch = 0;
          barFixes = 0;
        } else if (shown === false && barFixes < 3 && ++barMismatch >= 2 && Date.now() - barFixedAt > 3e3) {
          audio.updateLyricPos(media.currentTime);
          time = media.currentTime;
          barMismatch = 0;
          barFixes += 1;
          barFixedAt = Date.now();
        }
        if (typeof marksFeature !== "undefined") marksFeature.scheduleLive();
      } catch (err) {
        console.error(LOG_PREFIX, "字幕同步失败", err);
      }
    }, 500);
    return (type) => {
      if (!["SET_CURRENT_TIME", "SET_LYRIC_CONTENT", "SET_LYRIC_INDEX", "SET_LYRIC_INDEX_AUTO", "SET_QUEUE", "SET_TRACK", "NEXT_TRACK", "PREVIOUS_TRACK", "EMPTY_QUEUE", "REMOVE_FROM_QUEUE", "ON_PLAY", "ON_PAUSE", "WANT_SEEK", "SUBTITLE_SETTING"].includes(type)) return;
      force ||= type !== "SET_CURRENT_TIME";
      if (scheduled) return;
      scheduled = true;
      const run = () => {
        scheduled = false;
        const mustSync = force;
        force = false;
        try {
          loadSelected(mustSync);
          const audio = find();
          if (!audio?.lrcObj || typeof audio.updateLyricPos !== "function") return;
          const text = audio.lyricContent || "";
          const trackHash = currentTrack(vm.$store.state)?.hash;
          const changed = parser !== audio.lrcObj || content !== text || hash !== trackHash;
          if (changed) {
            parser = audio.lrcObj;
            content = text;
            hash = trackHash;
            time = null;
            barMismatch = 0;
            barFixes = 0;
            if (text) parser.setLyric(text);
          }
          if (!text) return;
          /*! 以真正在播的 audio 元素的时间为准。 */
          const media = findMedia(vm);
          const currentTime = media ? media.currentTime : audio.player?.currentTime;
          if (!Number.isFinite(currentTime) || currentTime < 0) return;
          if (changed || mustSync || time == null || Math.abs(currentTime - time) > 1.5) audio.updateLyricPos(currentTime);
          time = currentTime;
        } catch (err) {
          console.error(LOG_PREFIX, "字幕同步失败", err);
        }
      };
      if (typeof vm.$nextTick === "function") vm.$nextTick(run);
      else Promise.resolve().then(run);
    };
  }
  /*! 播放事件协调：实时位置先留在内存，每 15 秒或在暂停、切歌、离开页面时写入；界面可实时读取网站状态。 */
  /*! 历史与进度分开：开始播放即可记录历史；正数位置即可保存，无需先播放满 5 秒；听完则移除续播进度。 */
  function recordPosition(track, t, d, trackCount = 0) {
    if (!Number.isFinite(t) || t < 0) return;
    d = Number.isFinite(d) && d > 0 ? d : 0;
    if (featureToggles.enabled("progress")) {
      if (isFinished(t, d)) progressStore.save(track.hash, d, d, track.title);
      else if (t > 0) progressStore.save(track.hash, t, d, track.title);
    }
    if (!featureToggles.enabled("history")) return;
    const info = trackWorkInfo(track);
    if (!featureToggles.enabled("progress")) {
      /*! 播放进度关着时脚本完全不碰位置：上次听到哪一条、听到哪都保持关之前的样子，只更新“什么时候听过”，
       * 重新打开播放进度后接着放的还是关之前那一条、那个位置。没在历史里的作品才记下这一条，位置用记过的（没记过就是 0）。 */
      const previous = historyStore.all().find((item) => item.workId === info.workId);
      if (previous) {
        historyStore.touch({ ...previous, ...info, trackHash: previous.trackHash, trackTitle: previous.trackTitle, t: previous.t, d: previous.d, trackCount });
        return;
      }
      const saved = progressStore.find({ hash: track.hash, title: track.title, duration: d });
      t = saved ? saved.t : 0;
      d = saved && saved.d > 0 ? saved.d : d;
    }
    historyStore.touch({ ...info, trackHash: track.hash, trackTitle: track.title || "", t, d, trackCount });
  }
  function startSubtitleSync(vm) {
    const sync = createSubtitleSync(vm);
    progressFeature.syncSubtitles = sync;
    vm.$store.subscribe((mutation) => {
      if (mutation.type.startsWith("AudioPlayer/")) sync(mutation.type.slice("AudioPlayer/".length));
      else if (mutation.type === "Settings/UPDATE_SETTING" && mutation.payload?.key === "enableSubtitle") sync("SUBTITLE_SETTING");
    });
  }
  var progressFeature = {
    name: "progress",
    /*! 这部作品还有没有任何一条音轨的进度（清除全部或清除这部作品后就没有了）。 */
    workHasProgress(workId) {
      const prefix = `${workId}/`;
      return Object.keys(progressStore.all()).some((key) => key.startsWith(prefix) || key === String(workId));
    },
    clearedHash: null,
    init(vm) {
      const store = vm.$store;
      const syncSubtitles = createSubtitleSync(vm);
      this.syncSubtitles = syncSubtitles;
      let lastSaveAt = 0;
      let resumedHash = null;
      let lastKnown = null;
      let forgottenHash = null;
      let recorded = null;
      let resetting = false;
      let resetMedia = null;
      let observedHash = currentTrack(store.state)?.hash;
      let positionReady = true;
      const record = (snapshot) => {
        if (recorded && recorded.hash === snapshot.track.hash && recorded.t === snapshot.t) return;
        recordPosition(snapshot.track, snapshot.t, snapshot.d, queueTrackCount(store.state, snapshot.track));
        recorded = { hash: snapshot.track.hash, t: snapshot.t };
      };
      historyStore.onDelete((workId) => {
        resumeState.requestId++;
        const track = currentTrack(store.state);
        if (workId == null || track && trackWorkInfo(track).workId === workId) {
          lastKnown = null;
          recorded = null;
          forgottenHash = track && track.hash;
        }
      });
      const saveNow = () => {
        if (lastKnown) record(lastKnown);
        lastSaveAt = Date.now();
      };
      this.invalidate = () => {
        resumeState.requestId++;
        lastKnown = null;
        recorded = null;
        forgottenHash = currentTrack(store.state)?.hash;
        this.clearedHash = null;
      };
      /*! 清除当前音轨必须同时处理原生 audio 与 Vuex 状态，并让保存快照失效。
       * 重置期间忽略同步事件；重置后由 clearedHash 阻止迟到的自动播放，直到用户明确请求播放。
       */
      this.resetCurrent = (target = null) => {
        const track = currentTrack(store.state);
        if (target && !progressActions.matchesCurrent(vm, target)) return false;
        this.invalidate();
        if (!track) return false;
        this.clearedHash = track.hash;
        resumedHash = track.hash;
        const component = findAudioComponent(vm);
        guardResetAutoplay(component, () => this.clearedHash === currentTrack(store.state)?.hash);
        let media = component?.player?.media || component?.$el?.querySelector?.("audio");
        if (!media) {
          const audio = pageWindow.document.querySelectorAll("audio");
          if (audio.length === 1) media = audio[0];
        }
        resetMedia = media;
        resetting = true;
        try {
          store.commit("AudioPlayer/WANT_PAUSE");
          if (media && typeof media.pause === "function") media.pause();
          if (media) {
            try {
              media.currentTime = 0;
            } catch {
            }
          }
          store.commit("AudioPlayer/SET_CURRENT_TIME", 0);
          store.commit("AudioPlayer/ON_PAUSE");
        } finally {
          resetting = false;
        }
        return true;
      };
      progressStore.onClear(() => this.resetCurrent());
      try {
        progressStore.prune();
      } catch (err) {
        console.error(LOG_PREFIX, "清理旧进度失败", err);
      }
      store.subscribe((mutation, state) => {
        if (resetting) return;
        if (mutation.type.startsWith("AudioPlayer/")) syncSubtitles(mutation.type.slice("AudioPlayer/".length));
        else if (mutation.type === "Settings/UPDATE_SETTING" && mutation.payload?.key === "enableSubtitle") syncSubtitles("SUBTITLE_SETTING");
        const trackMutation = ["SET_QUEUE", "SET_TRACK", "NEXT_TRACK", "PREVIOUS_TRACK", "EMPTY_QUEUE", "REMOVE_FROM_QUEUE"].some((type) => mutation.type === `AudioPlayer/${type}`);
        if (trackMutation) resumeState.requestId++;
        const track = currentTrack(state);
        /*! Vuex subscribe 在 mutation 执行后通知；此时队列已变化，要立即保存旧快照而不是读取新队列的时间。 */
        if (observedHash !== track?.hash) {
          if (lastKnown) record(lastKnown);
          lastKnown = null;
          observedHash = track?.hash;
          resumedHash = null;
          positionReady = false;
          lastSaveAt = Date.now();
        }
        if (!track) return;
        const player = state.AudioPlayer;
        if (this.clearedHash === track.hash) {
          const playRequested = mutation.type === "AudioPlayer/WANT_PLAY" || mutation.type === "AudioPlayer/TOGGLE_WANT_PLAYING" && !player.playing || mutation.type === "AudioPlayer/SET_TRACK" || mutation.type === "AudioPlayer/SET_QUEUE" && mutation.payload?.resetPlaying;
          if (playRequested) this.clearedHash = null;
          else if (mutation.type === "AudioPlayer/ON_PLAY") {
            if (resetMedia && typeof resetMedia.pause === "function") resetMedia.pause();
            store.commit("AudioPlayer/WANT_PAUSE");
            store.commit("AudioPlayer/ON_PAUSE");
            return;
          }
        }
        if (mutation.type === "AudioPlayer/ON_PLAY") {
          forgottenHash = null;
          this.clearedHash = null;
          lastKnown = {
            track,
            t: positionReady && Number.isFinite(player.currentTime) ? Math.max(0, player.currentTime) : 0,
            d: positionReady ? player.duration : track.duration
          };
          record(lastKnown);
          lastSaveAt = Date.now();
        }
        if (mutation.type === "AudioPlayer/SET_CURRENT_TIME") {
          if (track.hash === forgottenHash && !player.playing) return;
          forgottenHash = null;
          this.clearedHash = null;
          positionReady = true;
          lastKnown = { track, t: player.currentTime, d: player.duration };
        }
        if (mutation.type === "AudioPlayer/SET_DURATION") {
          if (resumedHash === track.hash) return;
          resumedHash = track.hash;
          if (!featureToggles.enabled("progress")) return;
          const saved = progressStore.find({ hash: track.hash, title: track.title, duration: player.duration });
          /*! 等网站自己的“可以播放”处理走完再跳，不在它处理到一半时改位置。 */
          if (saved && saved.t > 0 && !isFinished(saved.t, player.duration)) setTimeout(() => {
            if (currentTrack(store.state)?.hash === track.hash) seekPlayer(vm, saved.t);
          }, 0);
        } else if (mutation.type === "AudioPlayer/SET_CURRENT_TIME") {
          if (Date.now() - lastSaveAt >= SAVE_INTERVAL_MS) saveNow();
        } else if (mutation.type === "AudioPlayer/ON_PAUSE") {
          saveNow();
        } else if (trackMutation) {
          resumedHash = null;
        }
      });
      pageWindow.addEventListener("pagehide", saveNow);
      pageWindow.document.addEventListener("visibilitychange", () => {
        if (pageWindow.document.visibilityState === "hidden") saveNow();
      });
      if (featureToggles.enabled("history")) historyView.mount(vm);
      if (featureToggles.enabled("progress")) trackHints.mount(vm);
    }
  };
  var trackHints = {
    mount(vm) {
      GM_addStyle(`
      .aop-track-hint { flex: none; display: flex; align-items: center; gap: 10px; margin-left: 16px;
        font-size: 12px; white-space: nowrap; }
      .aop-track-hint .aop-bar { flex: none; width: 120px; height: 4px; }
      .aop-track-clear { flex: none; min-height: 32px; padding: 5px 10px; border: 1px solid #b0bec5;
        border-radius: 4px; background: transparent; color: #455a64; font: inherit; font-weight: 500; cursor: pointer; }
      .aop-track-clear:hover { background: rgba(128,128,128,.15); }
      .aop-track-clear:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
      .body--dark .aop-track-clear { color: #eceff1; border-color: #78909c; }
      .q-item.bg-teal .aop-track-clear { color: #fff; border-color: rgba(255,255,255,.7); }
      .q-item.bg-teal .aop-track-hint .aop-fill { background: #fff; }
      @media (max-width: 600px) {
        .aop-track-hint { gap: 8px; margin-left: 8px; }
        .aop-track-hint .aop-bar { display: none; }
        .aop-track-clear { padding: 5px 8px; }
      }
    `);
      this.vm = vm;
      let scheduled = false;
      const run = () => {
        if (scheduled) return;
        scheduled = true;
        pageWindow.requestAnimationFrame(() => {
          scheduled = false;
          try {
            this.ensure();
          } catch (err) {
            console.error(LOG_PREFIX, "音轨进度提示", err);
          }
        });
      };
      new MutationObserver(run).observe(pageWindow.document.body, { childList: true, subtree: true });
      progressStore.onChange(run);
      onLocaleChange(run);
      vm.$store.subscribe((mutation) => {
        if (LIVE_MUTATIONS.includes(mutation.type)) run();
      });
      run();
    },
    // 当前音轨直接用实时状态；其他音轨使用持久化进度，因此 UI 更新不依赖定时写盘。
    positionOf(file) {
      const player = this.vm && this.vm.$store.state.AudioPlayer;
      if (progressFeature.clearedHash === file.hash && !player?.playing) return null;
      const playing = player && currentTrack(this.vm.$store.state);
      if (playing && playing.hash === file.hash && player.currentTime > 0) {
        return { t: player.currentTime, d: player.duration || file.duration || 0 };
      }
      if (!this.saved || this.savedVersion !== progressStore.version) {
        this.saved = progressStore.all();
        this.savedVersion = progressStore.version;
      }
      const all = this.saved;
      return findProgress(all, file) || null;
    },
    ensure() {
      const root = pageWindow.document.querySelector("#work-tree");
      let tree = null;
      for (let comp = root && root.__vue__; comp && comp.$el === root; comp = comp.$parent) {
        if (comp.$options && comp.$options.name === "WorkTree") tree = comp;
      }
      if (root) healthMonitor.check("trackHints", Boolean(tree && Array.isArray(tree.currentFolder)), () => tr("healthTrackHints"));
      if (!tree || !Array.isArray(tree.currentFolder)) return;
      this.locateCurrent(root, tree);
      for (const row of root.querySelectorAll(".q-item")) {
        let index = null;
        for (let comp = row.__vue__; comp && comp.$el === row; comp = comp.$parent) {
          if (typeof comp.$vnode?.key === "number") index = comp.$vnode.key;
        }
        const file = index == null ? null : tree.currentFolder[index];
        let hint = [...row.children].find((child) => child.classList.contains("aop-track-hint"));
        let saved = null;
        if (file && file.type === "audio" && file.hash) {
          saved = this.positionOf(file);
        }
        if (!saved) {
          if (hint) hint.remove();
          continue;
        }
        if (!hint) {
          hint = el("div", { class: "aop-track-hint" }, [
            el("div", { class: "aop-bar" }, el("div", { class: "aop-fill" })),
            el("span", { class: "aop-track-hint-text" }),
            progressActions.trackButton(this.vm, file)
          ]);
          row.append(hint);
        }
        progressActions.updateTrackButton(hint.querySelector(".aop-track-clear"), file);
        const d = saved.d || file.duration || 0;
        const done = isFinished(saved.t, d);
        hint.classList.toggle("aop-track-done", done);
        const width = `${done ? 100 : d ? Math.min(100, saved.t / d * 100) : 0}%`;
        const text = done ? tr("trackFinished") : tr("listenedTo", formatTime(saved.t));
        const label = hint.querySelector(".aop-track-hint-text");
        if (label.textContent !== text) label.textContent = text;
        const fill = hint.querySelector(".aop-fill");
        if (fill.style.width !== width) fill.style.width = width;
      }
      this.ensureWorkBar(root, tree);
    },
    /*! 打开正在播放的作品时，自动进到那条音轨所在的文件夹并滚到它那一行。每次打开页面只定位一次，之后自己切文件夹不会被拉回去。 */
    locateCurrent(root, tree) {
      if (this.locatedRoot === root) return;
      const current = currentTrack(this.vm.$store.state);
      const files = tree.tree || tree.$props?.tree;
      if (!Array.isArray(files) || !files.length) return;
      this.locatedRoot = root;
      if (!current || !current.hash) return;
      const find = (nodes, trail) => {
        for (const node of nodes || []) {
          if (node.type === "audio" && node.hash === current.hash) return trail;
          if (node.type === "folder") {
            const found = find(node.children, trail.concat(node.title));
            if (found) return found;
          }
        }
        return null;
      };
      const trail = find(files, []);
      if (!trail) return;
      const scroll = () => {
        const index = tree.currentFolder.findIndex((file) => file && file.hash === current.hash);
        if (index < 0) return;
        for (const row of root.querySelectorAll(".q-item")) {
          for (let comp = row.__vue__; comp && comp.$el === row; comp = comp.$parent) {
            if (comp.$vnode?.key === index) return row.scrollIntoView({ block: "center", behavior: "smooth" });
          }
        }
      };
      const same = Array.isArray(tree.path) && tree.path.length === trail.length && tree.path.every((name, i) => name === trail[i]);
      if (!same && Array.isArray(tree.path)) tree.path = trail;
      tree.$nextTick(() => pageWindow.requestAnimationFrame(scroll));
    },
    /*! 作品 id：先看当前目录里音频的 hash 前缀（如 1683351/2），没有音频时用网址里的 RJ 号。 */
    workIdOf(tree) {
      for (const file of tree.currentFolder) {
        if (file && typeof file.hash === "string" && file.hash.includes("/")) return file.hash.split("/")[0];
      }
      const id = String(this.vm.$route?.params?.id || "").replace(/^[A-Za-z]+/, "");
      return /^\d+$/.test(id) ? String(Number(id)) : null;
    },
    workKeys(workId) {
      return Object.keys(progressStore.all()).filter((key) => key.split("/")[0] === workId);
    },
    /*! 有进度时，在文件列表的路径那一行右边放一个“清除全部进度”按钮；点了先确认再清除。 */
    ensureWorkBar(root, tree) {
      const doc = pageWindow.document;
      let bar = doc.querySelector("[data-aop-work-progress]");
      const workId = this.workIdOf(tree);
      const player = this.vm.$store.state.AudioPlayer;
      const current = currentTrack(this.vm.$store.state);
      const keys = workId ? this.workKeys(workId) : [];
      const liveCurrent = current && String(current.hash).split("/")[0] === workId && player?.currentTime > 0 && progressFeature.clearedHash !== current.hash && !keys.some((key) => key === current.hash || progressSiblings({ [key]: progressStore.get(key) }, current).length) ? 1 : 0;
      const count = keys.length + liveCurrent;
      if (!workId || !count) {
        if (bar) bar.remove();
        return;
      }
      /*! 作品简介里那排按钮（加入收藏夹、标记进度、写评论、下载、反馈）找得到时，放在最后一个按钮后面，样子照着它做。 */
      const row = this.actionRow(root);
      if (row) {
        if (bar && !bar.classList.contains("aop-work-rowbtn")) {
          bar.remove();
          bar = null;
        }
        if (!bar) bar = this.rowButton(row.sample);
        if (bar && bar.previousElementSibling !== row.after) {
          /*! 同排按钮之间如果隔着空白文字，也照样隔一个，间距才一致。 */
          const gap = row.after.nextSibling && row.after.nextSibling.nodeType === 3 && /^\s+$/.test(row.after.nextSibling.textContent) || row.after.previousSibling && row.after.previousSibling.nodeType === 3 && /^\s+$/.test(row.after.previousSibling.textContent);
          if (bar.previousSibling && bar.previousSibling.nodeType === 3 && bar.previousSibling.aopGap) bar.previousSibling.remove();
          if (gap) {
            const space = doc.createTextNode(" ");
            space.aopGap = true;
            row.after.after(space, bar);
          } else row.after.after(bar);
        }
        if (bar) {
          bar.dataset.work = workId;
          this.alignRowButton(bar, row.sample);
          return;
        }
      } else if (bar && bar.classList.contains("aop-work-rowbtn")) {
        bar.remove();
        bar = null;
      }
      if (!bar) {
        bar = el("div", { class: "aop-work-progress", "data-aop-work-progress": "" }, el("button", {
          type: "button",
          class: "aop-work-clear",
          onclick: () => this.confirmWorkClear(bar.dataset.work)
        }, [Object.assign(el("i", { class: "q-icon", "aria-hidden": "true" }), { innerHTML: CLEAR_PROGRESS_ICON }), el("span", {}, tr("workProgressClear"))]));
      }
      /*! 路径那一行：文件列表里（或紧挨在列表上面）第一个不含音轨、有文字的元素；找不到时放在列表上方右侧。 */
      const isCrumbs = (node) => node && node !== bar && !node.matches(".q-item, .q-list") && !node.querySelector(".q-item, .q-btn, img") && /\S/.test(node.textContent || "") && (node.textContent || "").trim().length < 160;
      let host = root, crumbs = [...root.children].find(isCrumbs);
      if (!crumbs) {
        let prev = root.previousElementSibling;
        if (prev === bar) prev = prev.previousElementSibling;
        if (isCrumbs(prev)) {
          crumbs = prev;
          host = root.parentNode;
        }
      }
      if (crumbs) {
        host.classList.add("aop-work-host");
        crumbs.classList.add("aop-work-crumbs");
        bar.classList.add("aop-work-inline");
        if (bar.parentNode !== host) host.append(bar);
        const top = `${crumbs.offsetTop}px`, height = crumbs.offsetHeight ? `${crumbs.offsetHeight}px` : "";
        if (bar.style.top !== top) bar.style.top = top;
        if (bar.style.height !== height) bar.style.height = height;
      } else {
        bar.classList.remove("aop-work-inline");
        bar.style.height = "";
        bar.style.top = "";
        if (root.previousElementSibling !== bar) root.parentNode.insertBefore(bar, root);
      }
      bar.dataset.work = workId;
    },
    /*! 文件列表上方、不在播放器和弹窗里，至少有三个按钮挨在一起的那一排；取离文件列表最近的。 */
    actionRow(root) {
      const doc = pageWindow.document;
      const page = root.closest(".q-page") || doc.body;
      const before = (node) => !!(node.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING);
      const buttons = [...page.querySelectorAll(".q-btn")].filter((b) => before(b) && !b.closest(".q-chip, .q-menu, .q-dialog, .q-header, .q-drawer, .q-footer, [data-aop-work-progress]") && !b.matches(".q-btn--round, .q-btn--fab-mini") && !b.parentElement.closest(".q-btn"));
      let best = null;
      for (const button of buttons) {
        for (let node = button.parentElement, depth = 0; node && node !== page && depth < 3; node = node.parentElement, depth++) {
          if (node.contains(root)) break;
          const inside = buttons.filter((b) => node.contains(b));
          if (inside.length >= 3) {
            if (best && best.node !== node && node.contains(best.node)) break;
            if (!best || best.node !== node && (best.node.contains(node) || best.node.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) best = { node, inside };
            break;
          }
        }
      }
      if (!best) return null;
      const plain = best.inside.filter((b) => !b.classList.contains("q-btn-dropdown") && !b.querySelector(".q-btn-dropdown__arrow"));
      const sample = plain[plain.length - 1] || best.inside[best.inside.length - 1];
      let after = best.inside[best.inside.length - 1];
      while (after.parentElement && after.parentElement !== best.node) after = after.parentElement;
      const mine = best.node.querySelector(":scope > [data-aop-work-progress]");
      if (mine && after === mine) after = mine.previousElementSibling;
      return after ? { node: best.node, sample, after } : null;
    },
    rowButton(sample) {
      const doc = pageWindow.document;
      const btn = doc.createElement("button");
      btn.type = "button";
      /*! 照抄同排按钮的样式类（实心、阴影、圆角、字号、间距），只把颜色换成深橙色，表示这是清除操作。 */
      const colors = [...sample.classList].filter((cls) => /^(bg|text)-/.test(cls));
      btn.className = [...sample.classList].filter((cls) => !/^(bg|text)-/.test(cls) && !/^q-btn-dropdown/.test(cls)).concat(colors.length ? ["bg-deep-orange-7", "text-white"] : [], "aop-work-rowbtn").join(" ");
      if (sample.getAttribute("style")) btn.setAttribute("style", sample.getAttribute("style"));
      btn.innerHTML = sample.innerHTML;
      for (const node of btn.querySelectorAll(".q-ripple, .q-btn-dropdown__arrow, .q-btn-dropdown__arrow-container")) node.remove();
      const content = btn.querySelector(".q-btn__content");
      if (!content) return null;
      let icon = content.querySelector("i.q-icon");
      if (!icon) {
        icon = doc.createElement("i");
        icon.className = "q-icon on-left notranslate material-icons";
        content.prepend(icon);
      }
      /*! 图标用内嵌的线框图标，粗细和网站 Material 线框图标（如「反馈」）一致，不依赖网站图标字体里有没有这个字。 */
      icon.textContent = "";
      icon.innerHTML = CLEAR_PROGRESS_ICON;
      icon.setAttribute("aria-hidden", "true");
      const label = [...content.children].filter((node) => node !== icon).pop();
      if (label) label.textContent = tr("workProgressClear");
      else content.append(el("div", {}, tr("workProgressClear")));
      btn.setAttribute("data-aop-work-progress", "");
      btn.addEventListener("click", () => this.confirmWorkClear(btn.dataset.work));
      return btn;
    },
    /*! 网站这排按钮的图标边距、图标和文字的间距在不同版本里写法不一样，照抄样式类不一定对得上；
     * 所以按旁边那个按钮实际量出来的左右边距和间距，把清除按钮调成一样。量不到（还没排版）就不动。 */
    alignRowButton(btn, sample) {
      pageWindow.requestAnimationFrame(() => {
        if (!btn.isConnected || !sample.isConnected) return;
        const parts = (node) => {
          const box = node.getBoundingClientRect();
          const content = node.querySelector(".q-btn__content");
          const icon = content && content.querySelector(".q-icon");
          const label = content && [...content.children].filter((child) => child !== icon && !child.matches(".q-btn-dropdown__arrow, .q-btn-dropdown__arrow-container, .q-icon")).pop();
          if (!box.width || !label) return null;
          const text = label.getBoundingClientRect();
          const mark = icon ? icon.getBoundingClientRect() : null;
          return { left: (mark || text).left - box.left, right: box.right - text.right, gap: mark ? text.left - mark.right : null, icon };
        };
        const want = parts(sample), have = parts(btn);
        if (!want || !have || !have.icon) return;
        const key = `${Math.round(want.left)}/${Math.round(want.right)}/${Math.round(want.gap ?? -1)}`;
        if (btn.aopAligned === key) return;
        const css = pageWindow.getComputedStyle(btn);
        if (want.gap != null) have.icon.style.marginRight = `${Math.max(0, (parseFloat(pageWindow.getComputedStyle(have.icon).marginRight) || 0) + want.gap - have.gap)}px`;
        btn.style.paddingLeft = `${Math.max(0, (parseFloat(css.paddingLeft) || 0) + want.left - have.left)}px`;
        btn.style.paddingRight = `${Math.max(0, (parseFloat(css.paddingRight) || 0) + want.right - have.right)}px`;
        btn.aopAligned = key;
      });
    },
    async confirmWorkClear(workId) {
      const count = workId ? this.workKeys(workId).length : 0;
      const current = currentTrack(this.vm.$store.state);
      const live = current && String(current.hash).split("/")[0] === workId ? 1 : 0;
      if (!await uiConfirm(tr("workProgressConfirm", Math.max(count, live)), { ok: tr("workProgressClearOk"), danger: true })) return;
      this.clearWork(workId);
    },
    clearWork(workId) {
      const all = progressStore.all();
      for (const key of Object.keys(all)) if (key.split("/")[0] === workId) delete all[key];
      const current = currentTrack(this.vm.$store.state);
      if (current && String(current.hash).split("/")[0] === workId) progressFeature.resetCurrent();
      storage.set(PROGRESS_KEY, all);
      progressStore.changed();
    }
  };
  Object.assign(MESSAGES["zh-CN"], {
    workProgressClear: "清除全部进度",
    workProgressConfirm: (n) => `清除本作品 ${n} 条音轨的播放进度？播放历史里的位置也会一起清掉。`,
    workProgressClearOk: "清除",
  });
  Object.assign(MESSAGES.en, {
    workProgressClear: "Clear all progress",
    workProgressConfirm: (n) => `Clear playback progress for ${plural(n, "track", "tracks")} in this work? Its position in History is cleared too.`,
    workProgressClearOk: "Clear",
  });
  Object.assign(MESSAGES.ja, {
    workProgressClear: "すべての再開位置を消去",
    workProgressConfirm: (n) => `この作品の ${n} トラックの再開位置を消去しますか？履歴の再生位置も消えます。`,
    workProgressClearOk: "消去",
  });
  /*! 续听：整部作品的进度（听完几条）和续播按钮该叫什么。
   * 续播从哪条开始由上面的 pickResumeTrack 决定：听完的那条之后第一条没听完的。 */
  Object.assign(MESSAGES["zh-CN"], {
    playNext: "播放下一条",
    workDone: (done, total) => `已听完 ${done}/${total} 条`,
    workDoneSome: (n) => `已听完 ${n} 条`,
    nextAfter: (title) => `上一条已听完：${title}`
  });
  Object.assign(MESSAGES.en, {
    playNext: "Play next",
    workDone: (done, total) => `${done}/${total} tracks finished`,
    workDoneSome: (n) => `${plural(n, "track", "tracks")} finished`,
    nextAfter: (title) => `Finished: ${title}`
  });
  Object.assign(MESSAGES.ja, {
    playNext: "次のトラックへ",
    workDone: (done, total) => `${done}/${total} トラック聴き終わり`,
    workDoneSome: (n) => `${n} トラック聴き終わり`,
    nextAfter: (title) => `聴き終わり：${title}`
  });
  /*! 这部作品听完了几条：进度里属于这部作品、已听完的音轨，同一音轨的不同格式按标题只算一条。
   * total 来自历史记录里的 trackCount（播放时队列里的音轨数），没有时为 null。 */
  /*! 每部作品听完的音轨（按标题去重）。同一份进度对象只算一次，历史页一次显示很多部作品时不用每部都扫一遍全部进度。 */
  var finishedIndexCache = new WeakMap();
  function finishedByWork(all) {
    let index = finishedIndexCache.get(all);
    if (index) return index;
    index = new Map();
    for (const [hash, saved] of Object.entries(all)) {
      if (!saved || !isFinished(saved.t, saved.d)) continue;
      const workId = hash.split("/")[0];
      if (!index.has(workId)) index.set(workId, new Set());
      index.get(workId).add(titleKey(saved.title) || hash);
    }
    finishedIndexCache.set(all, index);
    return index;
  }
  /*! 播放历史显示和接着放用的位置一律以播放进度为准：进度清掉了，历史里这条的位置也就没了（作品、音轨、时间保留）。 */
  function withSavedPosition(entry, all = progressStore.all()) {
    if (!entry) return entry;
    const saved = findProgress(all, { hash: entry.trackHash, title: entry.trackTitle, duration: entry.d });
    return { ...entry, t: saved ? saved.t : 0, d: saved && saved.d > 0 ? saved.d : entry.d, hasPosition: Boolean(saved) };
  }
  function workListenState(entry, all = progressStore.all()) {
    const done = finishedByWork(all).get(String(entry.workId));
    const count = done ? done.size : 0;
    const total = entry.trackCount > 0 ? entry.trackCount : null;
    return { done: total ? Math.min(count, total) : count, total };
  }
  /*! resume：上次那条没听完；next：那条听完了，接着放下一条没听完的；replay：已知的音轨全部听完，从第一条重新放。 */
  function resumeKind(entry, state = workListenState(entry)) {
    if (!isFinished(entry.t, entry.d)) return "resume";
    return state.total && state.done >= state.total ? "replay" : "next";
  }
  function resumeLabel(kind) {
    return kind === "resume" ? tr("resume") : kind === "next" ? tr("playNext") : tr("replay");
  }
  function workDoneText(state) {
    if (!state.done) return "";
    return state.total ? tr("workDone", state.done, state.total) : tr("workDoneSome", state.done);
  }
  /*! 续播某部作品。正在放这部作品时用播放器里的实时位置，免得刚听完的这条还没写进历史。 */
  function resumeWork(vm, workId) {
    const latest = historyStore.all().find((item) => item.workId === workId);
    const track = currentTrack(vm.$store.state);
    if (track && trackWorkInfo(track).workId === workId) {
      const player = vm.$store.state.AudioPlayer;
      const info = trackWorkInfo(track);
      return resumeFromHistory(vm, {
        ...latest,
        ...info,
        workTitle: latest && latest.workTitle || info.workTitle,
        trackHash: track.hash,
        trackTitle: track.title || "",
        t: Number.isFinite(player.currentTime) ? player.currentTime : 0,
        d: Number.isFinite(player.duration) ? player.duration : 0,
        /*! 刚清掉进度时，网站播放器还停在当时那条音轨的 0:00。这时这部作品已没有任何进度，
         * 要和其他没有进度的作品一样从第一条开始，而不是从播放器里停着的那一条开始。 */
        hasPosition: player.currentTime > 0 || progressFeature.workHasProgress(info.workId)
      });
    }
    if (latest) return resumeFromHistory(vm, withSavedPosition(latest));
  }
  /*! 2.0.0 起去掉了首页的“继续收听”，启动时顺手删掉旧版留下的隐藏设置。 */
  var LEGACY_CONTINUE_HIDDEN_KEY = "continue-hidden";
  /*! 备份边界：仅处理脚本本地数据，不导出网站登录令牌；导入采用校验、合并、写入和失败回滚。 */
  var backupFeature = {
    name: "backup",
    read() {
      return this.clean({ history: historyStore.all(), progress: progressStore.all(), favorites: favoritesStore.all(), favoritesTab: storage.get("favorites-tab", "va") }, { lenient: true });
    },
    skipped: 0,
    /*! 读取本地数据时允许跳过坏记录，导入文件则严格校验；返回字段白名单，避免直接保存任意输入对象。 */
    clean(data, { lenient = false } = {}) {
      let skipped = 0;
      const object = (value) => value && typeof value === "object" && !Array.isArray(value);
      const list = (value, max) => {
        if (lenient && value == null) return [];
        if (!Array.isArray(value) || !lenient && value.length > max) throw new Error(tr("backupBadList"));
        return lenient ? value.slice(0, max) : value;
      };
      const each = (values, fn) => values.flatMap((value) => {
        if (!lenient) return [fn(value)];
        try {
          return [fn(value)];
        } catch {
          skipped++;
          return [];
        }
      });
      const text = (value, max = 2048, empty = false) => {
        if (typeof value !== "string" || !empty && !value.trim() || value.length > max) throw new Error(tr("backupBadText"));
        return value;
      };
      const number = (value = 0) => {
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
          if (lenient) return 0;
          throw new Error(tr("backupBadNumber"));
        }
        return value;
      };
      const hash = (value) => {
        if (!/^\d+\/[^\s]{1,512}$/.test(text(value, 530))) throw new Error(tr("backupBadTrack"));
        return value;
      };
      if (lenient && object(data)) {
        data = { ...data, favorites: object(data.favorites) ? data.favorites : {}, progress: object(data.progress) ? data.progress : {} };
      }
      if (!object(data) || !object(data.favorites) || !object(data.progress)) throw new Error(tr("backupBadStructure"));
      const history = each(list(data.history, 5e3), (item) => {
        if (!object(item) || !Number.isSafeInteger(item.workId) || item.workId <= 0) throw new Error(tr("backupBadWork"));
        const sourceId = text(item.sourceId, 80);
        if (!/^[a-zA-Z0-9_-]+$/.test(sourceId)) throw new Error(tr("backupBadSource"));
        const trackHash = hash(item.trackHash);
        if (Number(trackHash.split("/")[0]) !== item.workId) throw new Error(tr("backupTrackMismatch"));
        const result = { workId: item.workId, sourceId, workTitle: text(item.workTitle), trackHash, trackTitle: text(item.trackTitle, 2048, true), t: number(item.t), d: number(item.d), updatedAt: number(item.updatedAt) };
        /*! trackCount 是可有可无的附加信息（这部作品有几条音轨），不对就丢掉，不让整条记录作废。 */
        if (Number.isSafeInteger(item.trackCount) && item.trackCount >= 1 && item.trackCount <= 1e4) result.trackCount = item.trackCount;
        return result;
      });
      let positions = Object.entries(data.progress);
      if (positions.length > 5e4) {
        if (!lenient) throw new Error(tr("backupTooManyProgress"));
        positions = positions.sort(([, a], [, b]) => (b?.updatedAt || 0) - (a?.updatedAt || 0)).slice(0, 5e4);
      }
      const progress = Object.fromEntries(each(positions, ([key, item]) => {
        if (!object(item)) throw new Error(tr("backupBadProgress"));
        const title = typeof item.title === "string" && item.title.trim() && item.title.length <= 2048 ? { title: item.title } : {};
        return [hash(key), { t: number(item.t), d: number(item.d), ...title, updatedAt: number(item.updatedAt) }];
      }));
      const favorites = { groups: {} };
      for (const [type, { inbox }] of Object.entries(FAVORITE_TYPES)) {
        const names = each(list(data.favorites.groups?.[type], 1e3), (value) => text(value, 256));
        favorites.groups[type] = [...new Set([...names.map((name) => name === "未分组" ? inbox : name), inbox])];
        favorites[type] = each(list(data.favorites[type], 2e4), (item) => {
          if (!object(item)) throw new Error(tr("backupBadFollow"));
          const id = typeof item.id === "number" ? String(number(item.id)) : text(item.id, 512);
          const group = item.group === "未分组" ? inbox : item.group;
          const result = { id, name: text(item.name, 512), group: favorites.groups[type].includes(group) ? group : inbox, addedAt: number(item.addedAt) };
          if (item.siteId != null) result.siteId = typeof item.siteId === "number" ? number(item.siteId) : text(item.siteId, 512);
          if (item.aliases != null) result.aliases = [...new Set(each(list(item.aliases, 1e3), (value) => text(value, 512)))];
          /*! seenCount / seenAt：上次看过时这位声优（标签、社团）有多少部作品，用来算“新作 +N”。同样是附加信息，不对就丢掉。 */
          if (Number.isSafeInteger(item.seenCount) && item.seenCount >= 0) result.seenCount = item.seenCount;
          if (Number.isSafeInteger(item.seenAt) && item.seenAt > 0) result.seenAt = item.seenAt;
          return result;
        });
      }
      this.skipped = skipped;
      return { history, progress, favorites, favoritesTab: Object.hasOwn(FAVORITE_TYPES, data.favoritesTab) ? data.favoritesTab : "va" };
    },
    // version 是备份格式版本，scriptVersion 才是脚本版本；两者不要一起随发布递增。
    make() {
      return { format: "asmr-one-plus-backup", version: 1, scriptVersion: SCRIPT_VERSION, exportedAt: (new Date()).toISOString(), data: this.read() };
    },
    parse(text) {
      if (typeof text !== "string" || text.length > 10 * 1024 * 1024) throw new Error(tr("backupInvalidFile"));
      let file;
      try {
        file = JSON.parse(text);
      } catch {
        throw new Error(tr("backupNotJson"));
      }
      if (file?.format !== "asmr-one-plus-backup" || file.version !== 1) throw new Error(tr("backupUnsupported"));
      return this.clean(file.data);
    },
    /*! 合并不覆盖已有关注的分组；历史按作品、进度按 hash 取较新记录，已有数据时保留本地选中的标签页。 */
    merge(incoming, current = this.read()) {
      const hadLocal = current.history.length || Object.keys(current.progress).length || Object.keys(FAVORITE_TYPES).some((type) => current.favorites[type].length || current.favorites.groups[type].length > 1);
      const favorites = current.favorites;
      for (const type of Object.keys(FAVORITE_TYPES)) {
        favorites.groups[type] = [...new Set([...favorites.groups[type], ...incoming.favorites.groups[type]])];
        for (const item of incoming.favorites[type]) {
          const existing = favorites[type].find((entry) => sameFavorite(entry, item));
          if (!existing) favorites[type].push(item);
          else {
            if (existing.siteId == null && item.siteId != null) existing.siteId = item.siteId;
            existing.aliases = [...new Set([...favoriteNames(existing), ...favoriteNames(item)])];
            takeNewerSeen(existing, item);
          }
        }
      }
      const byWork = new Map();
      for (const item of [...incoming.history, ...current.history]) {
        const previous = byWork.get(item.workId);
        if (!previous || item.updatedAt >= previous.updatedAt) byWork.set(item.workId, previous && !item.trackCount && previous.trackCount ? { ...item, trackCount: previous.trackCount } : item);
        else if (!previous.trackCount && item.trackCount) byWork.set(item.workId, { ...previous, trackCount: item.trackCount });
      }
      const history = [...byWork.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, HISTORY_LIMIT);
      const progress = current.progress;
      for (const [key, value] of Object.entries(incoming.progress)) if (!progress[key] || value.updatedAt > progress[key].updatedAt) progress[key] = value;
      return { favorites, history, progress: pruneProgress(markFinishedProgress(history, progress), history), favoritesTab: hadLocal ? current.favoritesTab : incoming.favoritesTab };
    },
    apply(incoming) {
      const keys = ["history", "progress", "favorites", "favorites-tab"];
      const before = Object.fromEntries(keys.map((key) => [key, storage.get(key, void 0)]));
      const next = this.merge(this.clean(incoming), this.read());
      try {
        storage.set("history", next.history);
        storage.set("progress", next.progress);
        storage.set("favorites", { ...before.favorites, ...next.favorites, groups: { ...before.favorites?.groups, ...next.favorites.groups } });
        storage.set("favorites-tab", next.favoritesTab);
      } catch {
        try {
          for (const key of keys) {
            if (before[key] === void 0) storage.remove(key);
            else storage.set(key, before[key]);
          }
        } catch {
          throw new Error(tr("storageFailed"));
        }
        throw new Error(tr("importRolledBack"));
      }
      progressFeature.invalidate?.();
      progressStore.changed();
      for (const fn of favoritesStore.listeners) fn();
      if (historyView.container?.isConnected) historyView.renderInto(historyView.container);
    },
    download(vm) {
      try {
        const json = JSON.stringify(this.make(), null, 2);
        if (this.skipped) notify(vm, tr("exportSkipped", this.skipped));
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const link = el("a", { href: url, download: `asmr-one-plus-data-${(new Date()).toISOString().replace(/[:.]/g, "-")}.json` });
        pageWindow.document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1e3);
      } catch {
        notify(vm, tr("exportFailed"));
      }
    },
    choose(vm) {
      const input = el("input", { type: "file", accept: ".json,application/json", style: "display:none", "data-aop-backup-file": "" });
      input.addEventListener("cancel", () => input.remove());
      input.addEventListener("change", async () => {
        try {
          const file = input.files?.[0];
          if (!file) return;
          if (file.size > 10 * 1024 * 1024) throw new Error(tr("backupTooLarge"));
          const data = this.parse(await file.text());
          const count = Object.keys(FAVORITE_TYPES).reduce((sum, type) => sum + data.favorites[type].length, 0);
          this.read();
          if (!await uiConfirm(tr("importConfirm", count, data.history.length, Object.keys(data.progress).length, this.skipped, Object.keys(data.marks || {}).length), { ok: tr("importBackup") })) return;
          this.apply(data);
          notify(vm, tr("importDone"));
        } catch (err) {
          notify(vm, err.message || tr("importFailed"));
        } finally {
          input.remove();
        }
      });
      pageWindow.document.body.append(input);
      input.click();
    },
    buttons(vm) {
      const menu = el("details", { class: "aop-backup" });
      if (!this.outsideCloser) {
        this.outsideCloser = (event) => {
          for (const open of pageWindow.document.querySelectorAll("details.aop-backup[open]")) if (!open.contains(event.target)) open.open = false;
        };
        pageWindow.document.addEventListener("click", this.outsideCloser, true);
      }
      const pick = (action) => () => {
        menu.open = false;
        action();
      };
      menu.append(
        el("summary", { class: "aop-btn aop-data-button" }, tr("backup")),
        el("div", { class: "aop-backup-menu" }, [
          el("button", { class: "aop-btn aop-flat", "data-aop-backup": "export", onclick: pick(() => this.download(vm)) }, tr("exportBackup")),
          el("button", { class: "aop-btn aop-flat", "data-aop-backup": "import", onclick: pick(() => this.choose(vm)) }, tr("importBackup"))
        ])
      );
      return [menu];
    }
  };
  /*! 完整搜索快照：异步保存在当前站点的 IndexedDB，不写入个人数据备份。 */
  var CACHE_TTL = 5 * 60 * 1e3;
  var CACHE_LIMIT = 3;
  var memory = new Map();
  var database;
  var generation = 0;
  function openCache() {
    if (!database) database = new Promise((resolve) => {
      try {
        const request = pageWindow.indexedDB.open("asmr-one-plus-solo", 1);
        let expired = false;
        const timeout = setTimeout(() => {
          expired = true;
          resolve(null);
        }, 200);
        request.onupgradeneeded = () => request.result.createObjectStore("searches", { keyPath: "key" });
        request.onerror = request.onblocked = () => {
          clearTimeout(timeout);
          resolve(null);
        };
        request.onsuccess = () => {
          clearTimeout(timeout);
          const db = request.result;
          if (expired) {
            db.close();
            return;
          }
          db.onversionchange = () => {
            db.close();
            database = null;
          };
          resolve(db);
        };
      } catch {
        resolve(null);
      }
    });
    return database;
  }
  function valid(entry) {
    return entry && Number.isFinite(entry.createdAt) && Date.now() >= entry.createdAt && Date.now() - entry.createdAt < CACHE_TTL && Array.isArray(entry.result?.works) && Number.isSafeInteger(entry.result.pagination?.totalCount) && Array.isArray(entry.result.sourcePositions) && entry.result.sourcePositions.length === entry.result.works.length && entry.result.sourcePositions.every((position, i, positions) => Number.isSafeInteger(position) && position >= 0 && position < entry.result.pagination.totalCount && (i === 0 || position > positions[i - 1]));
  }
  function remember(entry) {
    memory.delete(entry.key);
    memory.set(entry.key, entry);
    while (memory.size > CACHE_LIMIT) memory.delete(memory.keys().next().value);
  }
  function publicResult(result) {
    const works = result.works.map(({ playlistStatus, userRating, progress, review_text, ...work }) => ({ ...work, playlistStatus: null, userRating: null }));
    return { ...result, works };
  }
  async function readSoloCache(key) {
    const local = memory.get(key);
    if (valid(local)) {
      remember(local);
      return publicResult(local.result);
    }
    memory.delete(key);
    const epoch = generation;
    const db = await openCache();
    if (!db || epoch !== generation) return null;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(null), 200);
      const done = (result) => {
        clearTimeout(timeout);
        resolve(result);
      };
      try {
        const request = db.transaction("searches").objectStore("searches").get(key);
        request.onerror = () => done(null);
        request.onsuccess = () => {
          const entry = request.result;
          if (epoch !== generation || !valid(entry)) return done(null);
          remember(entry);
          done(publicResult(entry.result));
        };
      } catch {
        done(null);
      }
    });
  }
  async function writeSoloCache(key, result) {
    const entry = { key, result: publicResult(result), createdAt: Date.now() };
    remember(entry);
    const epoch = generation;
    const db = await openCache();
    if (!db || epoch !== generation) return;
    await new Promise((resolve) => {
      try {
        const transaction = db.transaction("searches", "readwrite");
        transaction.oncomplete = transaction.onerror = transaction.onabort = resolve;
        const store = transaction.objectStore("searches");
        store.put(entry);
        const request = store.getAll();
        request.onsuccess = () => {
          const entries = request.result.sort((a, b) => b.createdAt - a.createdAt);
          entries.forEach((item, i) => {
            if (i >= CACHE_LIMIT || !valid(item)) store.delete(item.key);
          });
        };
      } catch {
        resolve();
      }
    });
  }
  async function clearSoloCache() {
    generation++;
    memory.clear();
    const db = await openCache();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const transaction = db.transaction("searches", "readwrite");
        transaction.oncomplete = transaction.onerror = transaction.onabort = resolve;
        transaction.objectStore("searches").clear();
      } catch {
        resolve();
      }
    });
  }
  async function removeSoloCache(key) {
    memory.delete(key);
    const db = await openCache();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const transaction = db.transaction("searches", "readwrite");
        transaction.oncomplete = transaction.onerror = transaction.onabort = resolve;
        transaction.objectStore("searches").delete(key);
      } catch {
        resolve();
      }
    });
  }
  /*! 单人出演：按原站顺序收集单人作品，再把真实总数和当前页交给原站分页器。 */
  var SOLO_QUERY = "aopSolo";
  var SOURCE_FIRST_SIZE = 50;
  var SOURCE_PAGE_SIZE = 800;
  var SOURCE_CONCURRENCY = 4;
  var sharedIndex = null;
  function hasSingleActor(owner) {
    if (owner.$route?.path !== "/works") return false;
    const terms = owner.parsedKeyword?.specialTerms || [];
    const actors = new Set(terms.filter(({ namespace, isExclude, value }) => (namespace === "va" || namespace === "v") && !isExclude && value).map(({ value }) => value));
    return actors.size === 1;
  }
  function soloEnabled(owner) {
    return owner.$route?.query?.[SOLO_QUERY] === "1" && hasSingleActor(owner);
  }
  function isSoloWork(work) {
    return Array.isArray(work?.vas) && work.vas.length === 1 && Boolean(work.vas[0]?.name);
  }
  function searchQuery(owner) {
    const { page, pageSize, ...params } = owner.requestParams;
    return { page, pageSize: Number(pageSize), params, key: JSON.stringify([getApiBase(owner), owner.loggedIn, owner.userName, params]) };
  }
  // 按原站顺序分段读取：50、50、100、200、400、800、800……每段都正好是“第 N 页、每页 size 条”，
  // 前面的小段先到，单人作品可以一段段接上，第一页更快出来，也不用为了预览把开头重复下载一遍。
  function soloChunkSize(offset, limit) {
    if (offset === 0) return Math.min(SOURCE_FIRST_SIZE, limit);
    let size = Math.min(SOURCE_FIRST_SIZE, limit);
    while (size * 2 <= Math.min(offset, limit) && offset % (size * 2) === 0) size *= 2;
    return offset % size === 0 ? size : 0;
  }
  async function loadSoloWorks(owner, params, token, onProgress, seed = null, rowsWanted = 0) {
    token.throwIfRequested();
    const request = owner.$options.methods.makeMainRequest;
    const { keyword, globalFilter } = owner;
    const pageSizeError = (error) => error.response?.status === 400 && error.response.data?.errors?.some((item) => item.param === "pageSize");
    const fetchPage = async (page, size) => {
      token.throwIfRequested();
      const context = Object.create(owner, {
        keyword: { value: keyword },
        globalFilter: { value: globalFilter },
        requestParams: { value: { ...params, withPlaylistStatus: [], page, pageSize: size } }
      });
      return request.call(context, token);
    };
    const validPagination = (data) => Number.isSafeInteger(data?.pagination?.totalCount) && data.pagination.totalCount >= 0 && Number.isInteger(data.pagination.pageSize) && data.pagination.pageSize >= 1;
    const changed = () => new Error("读取单人作品时搜索结果发生变化");
    if (seed && (!validPagination(seed) || !Array.isArray(seed.works))) seed = null;
    if (seed?.pagination.currentPage === 1) {
      const { pageSize, totalCount } = seed.pagination;
      if (seed.works.length !== Math.min(pageSize, totalCount)) throw changed();
      onProgress(seed.works.filter(isSoloWork));
      if (seed.works.length === totalCount) {
        if (new Set(seed.works.map((work) => work?.id)).size !== seed.works.length || seed.works.some((work) => work?.id == null)) {
          throw new Error("搜索结果出现重复或无效的作品编号");
        }
        return { works: seed.works.filter(isSoloWork), sourcePositions: seed.works.flatMap((work, i) => isSoloWork(work) ? [i] : []), pagination: seed.pagination };
      }
    }
    let total = null;
    let pagination;
    let limit = SOURCE_PAGE_SIZE;
    let planned = 0;
    const queue = [];
    const plan = () => {
      // 还不知道总数时先排前几段（最多 50、50、100、200），知道总数后再排到结尾。
      // 没借到原站第一页时只排够当前页的两三段，让第一段少跟别的请求抢带宽，第一页早点出来。
      const ahead = seed ? SOURCE_FIRST_SIZE * 8 : Math.min(SOURCE_FIRST_SIZE * 8, Math.max(SOURCE_FIRST_SIZE * 2, rowsWanted * 2));
      while (total == null ? planned < ahead : planned < total) {
        const size = soloChunkSize(planned, limit);
        queue.push({ offset: planned, size });
        planned += size;
      }
    };
    const works = [];
    const sourcePositions = [];
    const seen = new Set();
    const pending = new Map();
    let committed = 0;
    const commit = (offset, rows) => {
      pending.set(offset, rows);
      while (pending.has(committed)) {
        const chunk = pending.get(committed);
        pending.delete(committed);
        for (const work of chunk.rows) {
          if (work?.id == null || seen.has(work.id)) throw new Error("搜索结果出现重复或无效的作品编号");
          seen.add(work.id);
          if (isSoloWork(work)) {
            works.push(work);
            sourcePositions.push(seen.size - 1);
          }
        }
        committed += chunk.size;
        onProgress(works);
      }
    };
    let wake;
    let waiting = new Promise((resolve) => {
      wake = resolve;
    });
    const notify = () => {
      wake();
      waiting = new Promise((resolve) => {
        wake = resolve;
      });
    };
    const load = async ({ offset, size }) => {
      const page = offset / size + 1;
      let data;
      try {
        ({ data } = await fetchPage(page, size));
      } catch (error) {
        if (size <= SOURCE_FIRST_SIZE || !pageSizeError(error)) throw error;
        data = null;
      }
      token.throwIfRequested();
      if (!data || validPagination(data) && data.pagination.currentPage === page && data.pagination.pageSize < size) {
        // 网站不接受这么大的每页条数：以后都用更小的段，这一段拆开重排
        limit = Math.min(limit, size / 2);
        const parts = [];
        for (let at = offset; at < offset + size; ) {
          const part = soloChunkSize(at, limit);
          parts.push({ offset: at, size: part });
          at += part;
        }
        queue.unshift(...parts.filter((part) => total == null || part.offset < total));
        notify();
        return;
      }
      if (!validPagination(data) || data.pagination.currentPage !== page || data.pagination.pageSize !== size) throw new Error("单人作品搜索返回了无效的分页数据");
      if (total == null) {
        total = data.pagination.totalCount;
        pagination = data.pagination;
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].offset >= total) queue.splice(i, 1);
        plan();
        notify();
      } else if (data.pagination.totalCount !== total) throw changed();
      if (!Array.isArray(data.works) || data.works.length !== Math.max(0, Math.min(size, total - offset))) throw changed();
      commit(offset, { rows: data.works, size: Math.max(0, Math.min(size, total - offset)) });
    };
    let active = 0;
    const worker = async () => {
      while (true) {
        token.throwIfRequested();
        const chunk = queue.shift();
        if (!chunk) {
          if (total != null && active === 0) return;
          await waiting;
          continue;
        }
        if (total != null && chunk.offset >= total) continue;
        active++;
        try {
          await load(chunk);
        } finally {
          active--;
          notify();
        }
      }
    };
    plan();
    await Promise.all(Array.from({ length: SOURCE_CONCURRENCY }, worker));
    token.throwIfRequested();
    if (committed !== total) throw changed();
    return { works, sourcePositions, pagination: { ...pagination, currentPage: 1, pageSize: Math.min(100, limit), totalCount: total } };
  }
  async function refreshPageState(owner, result, start, rows, token, isCurrent) {
    const { params } = searchQuery(owner);
    const { keyword, globalFilter } = owner;
    const size = Math.min(100, result.pagination.pageSize);
    const pages = [...new Set(result.sourcePositions.slice(start, start + rows.length).map((position) => Math.floor(position / size) + 1))];
    const fresh = new Map();
    let next = 0;
    const worker = async () => {
      while (next < pages.length) {
        token.throwIfRequested();
        const page = pages[next++];
        const context = Object.create(owner, {
          keyword: { value: keyword },
          globalFilter: { value: globalFilter },
          requestParams: { value: { ...params, page, pageSize: size } }
        });
        const response = await owner.$options.methods.makeMainRequest.call(context, token);
        token.throwIfRequested();
        const { pagination, works } = response.data;
        if (pagination?.currentPage !== page || pagination.pageSize !== size || pagination.totalCount !== result.pagination.totalCount || !Array.isArray(works)) return false;
        for (const work of works) fresh.set(work.id, work);
      }
      return true;
    };
    const valid2 = (await Promise.all([worker(), worker()])).every(Boolean) && rows.every((work) => isSoloWork(fresh.get(work.id)));
    if (!isCurrent()) return true;
    if (!valid2) return false;
    for (const work of rows) {
      const update = fresh.get(work.id);
      work.playlistStatus = update.playlistStatus ?? null;
      work.userRating = update.userRating ?? null;
    }
    return true;
  }
  function bindWorks(owner, schedule) {
    const state = { index: null };
    const nativeRequest = owner.makeMainRequest;
    let stateRefresh;
    let nativeSnapshot;
    const captureNative = (data, key) => {
      const pagination = data?.pagination;
      if (!Array.isArray(data?.works) || !Number.isSafeInteger(pagination?.totalCount) || pagination.totalCount < 0 || !Number.isSafeInteger(pagination.currentPage) || pagination.currentPage < 1 || !Number.isSafeInteger(pagination.pageSize) || pagination.pageSize < 1 || data.works.length !== Math.max(0, Math.min(pagination.pageSize, pagination.totalCount - (pagination.currentPage - 1) * pagination.pageSize))) return;
      nativeSnapshot = { data: { ...data, works: data.works.slice() }, key, createdAt: Date.now() };
    };
    if (!soloEnabled(owner) && !owner.loading) captureNative({ works: owner.works, pagination: owner.pagination }, searchQuery(owner).key);
    const discard = () => {
      const index = state.index;
      if (index?.previewOwner === owner) index.showPage = null;
      if (index && !index.ready) index.source.cancel("Solo search changed");
      state.index = null;
    };
    const prepare = () => {
      const { page, pageSize, params, key } = searchQuery(owner);
      if (state.index?.source.token.reason) discard();
      if (state.index?.key !== key) {
        discard();
        if (sharedIndex?.key === key && !sharedIndex.source.token.reason) {
          state.index = sharedIndex;
        } else {
          if (sharedIndex) sharedIndex.source.cancel("Another solo search started");
          const source = owner.$axios.CancelToken.source();
          const index = { key, source, ready: false, works: [], showPage: null };
          state.index = index;
          sharedIndex = index;
          index.result = (async () => {
            const cached = await readSoloCache(key);
            source.token.throwIfRequested();
            if (searchQuery(owner).key !== key) throw new Error("Solo search changed");
            if (cached) {
              index.fromCache = true;
              return cached;
            }
            const seed = nativeSnapshot?.key === key && Date.now() - nativeSnapshot.createdAt < 3e4 ? nativeSnapshot.data : null;
            const result = await loadSoloWorks(owner, params, source.token, (works) => {
              index.works = works;
              index.showPage?.();
            }, seed, page * pageSize);
            void writeSoloCache(key, result);
            return result;
          })().then((result) => {
            index.ready = true;
            index.works = result.works;
            return result;
          }, (err) => {
            source.cancel("Solo search failed");
            throw err;
          }).finally(() => {
            if (sharedIndex === index) sharedIndex = null;
            schedule();
          });
          index.result.catch(() => {
          });
        }
        schedule();
      }
      return state.index;
    };
    const requestSolo = async (token) => {
      const { page, pageSize, key } = searchQuery(owner);
      prepare();
      const index = state.index;
      const offset = (page - 1) * pageSize;
      let shown = false;
      const stillOnPage = () => {
        if (token.reason || owner._isDestroyed || !soloEnabled(owner)) return false;
        const current = searchQuery(owner);
        return current.key === key && current.page === page && current.pageSize === pageSize;
      };
      const showPage = () => {
        if (shown || index.works.length < offset + pageSize || !stillOnPage()) return;
        owner.works = index.works.slice(offset, offset + pageSize);
        owner.loading = false;
        shown = true;
        schedule();
      };
      if (!index.ready) {
        index.previewOwner = owner;
        index.showPage = showPage;
        showPage();
      }
      let result;
      try {
        result = await index.result;
      } catch (err) {
        if (shown && index.showPage === showPage && stillOnPage()) owner.works = [];
        if (state.index === index) discard();
        throw err;
      } finally {
        if (index.showPage === showPage) index.showPage = null;
        token.throwIfRequested();
      }
      const last = Math.max(1, Math.ceil(result.works.length / pageSize));
      const currentPage = Math.min(Math.max(1, page), last);
      if (currentPage !== page && stillOnPage()) {
        const { path, query, hash } = owner.$route;
        owner.$router.replace({ path, query: { ...query, page: currentPage }, hash }).catch(() => {
        });
      }
      const start = (currentPage - 1) * pageSize;
      const rows = result.works.slice(start, start + pageSize);
      if (rows.length && (index.fromCache && owner.loggedIn || owner.requestParams.withPlaylistStatus?.length)) {
        const refresh = owner.$axios.CancelToken.source();
        stateRefresh = refresh;
        void refreshPageState(
          owner,
          result,
          start,
          rows,
          refresh.token,
          () => !refresh.token.reason && state.index === index && stillOnPage()
        ).then(async (valid2) => {
          if (valid2 || refresh.token.reason) return;
          await removeSoloCache(key);
          if (state.index !== index || !stillOnPage()) return;
          discard();
          owner.requestWorksQueue(false);
        }).catch((err) => {
          if (!refresh.token.reason) console.warn(LOG_PREFIX, "单人作品当前页标记刷新失败", err);
        });
      }
      return {
        data: {
          works: rows,
          pagination: { ...result.pagination, currentPage, pageSize, totalCount: result.works.length }
        }
      };
    };
    owner.makeMainRequest = function(token) {
      stateRefresh?.cancel("Page changed");
      if (!soloEnabled(owner)) {
        if (state.index && !state.index.ready) discard();
        return nativeRequest.call(this, token);
      }
      return requestSolo(token);
    };
    owner.$watch(() => [soloEnabled(owner), searchQuery(owner).key], ([enabled, key], [wasEnabled]) => {
      stateRefresh?.cancel("Search changed");
      if (state.index && (state.index.key !== key || !hasSingleActor(owner) || !enabled && !state.index.ready)) discard();
      if (enabled !== wasEnabled && owner.$route?.path === "/works") owner.requestWorksQueue();
      schedule();
    });
    owner.$watch(() => owner.loading, (loading) => {
      if (!loading && hasSingleActor(owner) && !soloEnabled(owner)) {
        captureNative({ works: owner.works, pagination: owner.pagination }, searchQuery(owner).key);
      }
    });
    owner.$once("hook:beforeDestroy", () => {
      stateRefresh?.cancel("Page closed");
      discard();
    });
    if (soloEnabled(owner)) owner.requestWorksQueue();
    return state;
  }
  function worksOwner(heading) {
    for (let node = heading; node; node = node.parentElement) {
      /*! 列表页外面套着 keep-alive，两者共用一个根元素，__vue__ 指向最后更新的那个；从最里层的组件找起，外层单独更新过也能找到列表页。 */
      let inner = node.__vue__;
      while (inner?._vnode?.componentInstance) inner = inner._vnode.componentInstance;
      for (let owner = inner; owner; owner = owner.$parent) {
        if (owner.$options?.name === "Works" && typeof owner.$options.methods?.makeMainRequest === "function" && typeof owner.requestWorksQueue === "function" && typeof owner.$axios?.CancelToken?.source === "function") return owner;
      }
    }
    return null;
  }
  var soloWorksFeature = {
    name: "solo works",
    init(vm) {
      GM_addStyle(`
      .row.aop-solo-toolbar { justify-content: flex-start; align-items: center; gap: 6px 10px; }
      .aop-solo-toolbar > :last-child { margin-inline-start: auto; }
      .aop-solo-works { display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        min-height: 36px; padding: 0 12px; border: 1px solid rgba(0, 0, 0, .24); border-radius: 20px;
        background: transparent; color: inherit; font: inherit; white-space: nowrap; cursor: pointer; }
      .body--dark .aop-solo-works { border-color: rgba(255, 255, 255, .4); }
      .aop-solo-works .material-icons { font-size: 18px; }
      .aop-solo-works:hover { background: rgba(127, 127, 127, .1); }
      .aop-solo-works[aria-pressed="true"] { color: var(--q-color-primary, #1976d2); border-color: currentColor;
        background: rgba(25, 118, 210, .1); }
      .body--dark .aop-solo-works[aria-pressed="true"] { color: #90caf9; }
      .aop-solo-works:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
      .aop-solo-indexing h1.text-h5 + span,
      .aop-solo-indexing .q-page > .q-mt-lg.q-mb-xl.text-center,
      .aop-solo-indexing .q-page > .q-pt-lg.q-pb-md.flex-center { display: none !important; }
    `);
      const doc = pageWindow.document;
      const bindings = new WeakMap();
      let mountedToolbar;
      let indexingRoot;
      const label = el("span");
      const loading = el("span", { class: "text-caption", role: "status" });
      const control = el("button", { type: "button", class: "aop-solo-works", onkeydown: (event) => {
        if (event.key === " " || event.key === "Enter") event.stopPropagation();
      }, onclick: () => {
        const route = vm.$route;
        if (route.path !== "/works" || !mountedToolbar) return;
        const query = { ...route.query };
        delete query.page;
        if (query[SOLO_QUERY] === "1") delete query[SOLO_QUERY];
        else query[SOLO_QUERY] = "1";
        vm.$router.push({ path: route.path, query, hash: route.hash }).catch(() => {
        });
      } }, [el("i", { class: "material-icons", "aria-hidden": "true" }, "person"), label]);
      let soloKey = null;
      const ensure = () => {
        const route = vm.$route;
        const heading = route?.path === "/works" && doc.querySelector(".q-page-container h1.text-h5");
        const owner = heading && worksOwner(heading);
        /*! 换了页面或标题元素就从头计时，不在作品列表页时清掉，免得上一页的“可疑”记录让下一页一打开就报错。 */
        const key = heading ? route.fullPath : null;
        if (!heading || heading !== soloKey?.heading || key !== soloKey?.key) {
          soloKey = heading ? { heading, key } : null;
          healthMonitor.clear("solo");
        }
        if (heading) {
          const keyword = route.query && route.query.keyword;
          const singleActor = typeof keyword === "string" && (keyword.match(/\$(?:va|v):[^$]+\$/g) || []).length === 1;
          healthMonitor.check("solo", Boolean(owner) || !singleActor, () => tr("healthSolo"));
        }
        let state;
        if (owner && hasSingleActor(owner)) {
          if (!bindings.has(owner)) bindings.set(owner, bindWorks(owner, schedule));
          state = bindings.get(owner);
        }
        const enabled = Boolean(state && soloEnabled(owner));
        const toolbar = state && heading.parentElement.nextElementSibling?.querySelector(".q-page > .row.justify-between");
        if (toolbar !== mountedToolbar) {
          mountedToolbar?.classList.remove("aop-solo-toolbar");
          mountedToolbar = toolbar || null;
        }
        if (toolbar?.firstElementChild) {
          toolbar.classList.add("aop-solo-toolbar");
          if (toolbar.firstElementChild.nextElementSibling !== control) toolbar.firstElementChild.after(control);
          control.setAttribute("aria-pressed", String(enabled));
          const text = tr("soloWorksOnly");
          if (label.textContent !== text) label.textContent = text;
        } else {
          control.remove();
        }
        const indexing = Boolean(enabled && state.index && !state.index.ready);
        const root = indexing ? owner.$el : null;
        if (root !== indexingRoot) {
          indexingRoot?.classList.remove("aop-solo-indexing");
          indexingRoot = root;
          indexingRoot?.classList.add("aop-solo-indexing");
        }
        if (toolbar?.firstElementChild && indexing) {
          const text = tr(owner.works.length ? "soloWorksLoadingPages" : "soloWorksLoading");
          if (loading.textContent !== text) loading.textContent = text;
          if (control.nextElementSibling !== loading) control.after(loading);
        } else loading.remove();
      };
      let scheduled = false;
      const schedule = () => {
        if (!mountedToolbar && vm.$route?.path !== "/works") {
          soloKey = null;
          healthMonitor.clear("solo");
          return;
        }
        if (scheduled) return;
        scheduled = true;
        pageWindow.requestAnimationFrame(() => {
          scheduled = false;
          try {
            ensure();
          } catch (err) {
            console.error(LOG_PREFIX, "单人出演筛选", err);
          }
        });
      };
      new MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true });
      vm.$watch(() => vm.$route, schedule);
      onLocaleChange(schedule);
      schedule();
    }
  };
  async function clearSoloWorksCache() {
    sharedIndex?.source.cancel("Solo cache cleared");
    sharedIndex = null;
    await clearSoloCache();
  }
  /*! 数据管理独立页面：备份的唯一界面入口，并提供全部进度/全部脚本数据的清除操作。 */
  /*! 「清除全部进度」按钮的图标：Material 线框风格的重置图标，粗细和网站其他线框图标一致。 */
  var CLEAR_PROGRESS_ICON = '<svg viewBox="0 -960 960 960" width="1em" height="1em" aria-hidden="true" style="display:block"><path fill="currentColor" d="M440-122q-121-15-200.5-105.5T160-440q0-66 26-126.5T260-672l57 57q-38 34-57.5 79T240-440q0 88 56 155.5T440-202v80Zm80 0v-80q87-16 143.5-83T720-440q0-100-70-170t-170-70h-3l44 44-56 56-140-140 140-140 56 56-44 44h3q134 0 227 93t93 227q0 121-79.5 211.5T520-122Z"/></svg>';
  /*! 功能开关：每个功能可以单独关掉。只存本机（手机和电脑可以开得不一样），默认全开；
   * 存的是“关掉了哪些”，以后加的新功能默认是开的。关掉的功能在页面加载时整个不启动（不加样式、不监听、不改页面），所以切换后要刷新才生效。 */
  var FEATURES_OFF_KEY = "features-off";
  var TOGGLEABLE_FEATURES = ["progress", "history", "subtitle-marks", "favorites", "solo works"];
  Object.assign(MESSAGES["zh-CN"], {
    featureToggles: "功能开关",
    featureToggleHints: {
      progress: "记住听到哪、下次接着放，作品页的进度和清除按钮",
      history: "播放历史页",
      "subtitle-marks": "字幕面板（字幕按钮、双击字幕条）、字幕标记",
      favorites: "我的关注页和星标"
    }
  });
  Object.assign(MESSAGES.en, {
    featureToggles: "Features",
    featureToggleHints: {
      progress: "Resume where you left off, progress on work pages",
      history: "History page",
      "subtitle-marks": "Subtitle panel (subtitle button, double-click the bar), subtitle marks",
      favorites: "Following page and stars"
    }
  });
  Object.assign(MESSAGES.ja, {
    featureToggles: "機能のオン・オフ",
    featureToggleHints: {
      progress: "続きから再生、作品ページの進捗",
      history: "履歴ページ",
      "subtitle-marks": "字幕パネル（字幕ボタン・字幕バーのダブルクリック）、字幕マーク",
      favorites: "フォローページと星"
    }
  });
  var featureToggles = {
    startOff: null,
    off() {
      const value = storage.get(FEATURES_OFF_KEY, []);
      return Array.isArray(value) ? value.filter((name) => TOGGLEABLE_FEATURES.includes(name)) : [];
    },
    /*! 这次页面加载时的状态：功能是按加载时的设置启动的，中途改开关不影响已经在跑的功能。 */
    enabled(name) {
      if (!this.startOff) this.startOff = this.off();
      return !this.startOff.includes(name);
    },
    set(name, on) {
      const next = new Set(this.off());
      if (on) next.delete(name);
      else next.add(name);
      if (next.size) storage.set(FEATURES_OFF_KEY, [...next]);
      else storage.remove(FEATURES_OFF_KEY);
    },
    card() {
      const names = tr("featureNames") || {};
      const hints = tr("featureToggleHints") || {};
      /*! 各功能在页面加载时接进网站（加页面路由、订阅播放器状态、改侧栏），Vue Router 加上的路由没法再拿掉，
       * 所以不当场拆装，而是保存后自动刷新页面；等开关动画走完再刷，刷新前播放进度会照常保存。 */
      let reloadTimer = 0;
      const changed = () => {
        if (!this.startOff) this.startOff = this.off();
        const now = this.off();
        const same = now.length === this.startOff.length && now.every((name) => this.startOff.includes(name));
        pageWindow.clearTimeout(reloadTimer);
        if (!same) reloadTimer = pageWindow.setTimeout(() => pageWindow.location.reload(), 350);
      };
      const off = this.off();
      return el("section", { class: "aop-card aop-data-card aop-toggles", "data-aop-toggles": "" }, [
        el("h2", { class: "aop-toggles-title" }, tr("featureToggles")),
        ...TOGGLEABLE_FEATURES.map((name) => {
          const input = el("input", { type: "checkbox", role: "switch", class: "aop-switch", "data-feature": name });
          input.checked = !off.includes(name);
          input.addEventListener("change", () => {
            this.set(name, input.checked);
            changed();
          });
          return el("label", { class: "aop-toggle" }, [
            el("span", { class: "aop-toggle-text" }, [el("span", { class: "aop-toggle-name" }, names[name] || name), hints[name] ? el("span", { class: "aop-toggle-hint" }, hints[name]) : null]),
            input
          ]);
        })
      ]);
    }
  };
  var DATA_PATH = "/script-data";
  var dataManagementFeature = {
    name: "data-management",
    init(vm) {
      this.vm = vm;
      GM_addStyle(`
      .aop-data-card { overflow: visible; }
      .aop-toggles { margin-top: 16px; padding: 8px 0; }
      .aop-toggles-title { margin: 0; padding: 12px 20px 4px; font-size: 16px; line-height: 24px; font-weight: 500; }
      .aop-toggle { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 8px 20px; cursor: pointer; }
      .aop-toggle:hover { background: rgba(128,128,128,.06); }
      .aop-toggle-text { display: flex; flex-direction: column; min-width: 0; }
      .aop-toggle-name { font-size: 14px; line-height: 20px; }
      .aop-toggle-hint { font-size: 12px; line-height: 18px; opacity: .6; }
      .aop-switch { -webkit-appearance: none; appearance: none; position: relative; flex: none; width: 36px; height: 14px; margin: 0 4px; border-radius: 7px;
        background: rgba(0,0,0,.38); cursor: pointer; transition: background .2s; }
      .aop-switch::before { content: ""; position: absolute; top: -3px; left: -4px; width: 20px; height: 20px; border-radius: 50%;
        background: #fafafa; box-shadow: 0 1px 3px rgba(0,0,0,.4); transition: transform .2s, background .2s; }
      .aop-switch:checked { background: rgba(25,118,210,.5); }
      .aop-switch:checked::before { transform: translateX(24px); background: #1976d2; }
      .body--dark .aop-switch { background: rgba(255,255,255,.3); }
      .body--dark .aop-switch::before { background: #bdbdbd; }
      .body--dark .aop-switch:checked { background: rgba(144,202,249,.5); }
      .body--dark .aop-switch:checked::before { background: #90caf9; }
      .aop-switch:focus-visible { outline: 2px solid #1976d2; outline-offset: 6px; }
        border-radius: 4px; background: rgba(25,118,210,.08); font-size: 14px; }
      @media (max-width: 700px) { .aop-toggle { padding: 8px 16px; } .aop-toggles-title { padding: 12px 16px 4px; } }
      .aop-data-row { display: flex; align-items: center; justify-content: space-between; gap: 20px;
        padding: 20px; border-bottom: 1px solid rgba(128,128,128,.2); }
      .aop-data-row:last-child { border-bottom: none; }
      .aop-data-hint { margin: 0; font-size: 14px; line-height: 1.6; }
      .aop-data-actions { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: 12px; max-width: 100%; }
      .aop-data-actions .aop-backup-menu { left: auto; right: 0; max-width: calc(100vw - 56px); }
      .aop-data-actions .aop-data-button { display: flex; align-items: center; justify-content: center;
        box-sizing: border-box; width: 180px; max-width: 100%; min-height: 36px; padding: 6px 14px;
        font-size: 13px; line-height: 22px; background: transparent; color: inherit; border: 1px solid rgba(128,128,128,.5); }
      .aop-data-actions .aop-data-danger { color: #c10015; border-color: currentColor; }
      .body--dark .aop-data-actions .aop-data-danger { color: #ff8a80; }
      .aop-data-actions .aop-data-button:hover { background: rgba(128,128,128,.1); }
      .aop-data-actions .aop-data-button:focus-visible { outline: 2px solid #1976d2; outline-offset: 2px; }
      @media (max-width: 700px) {
        .aop-data-row { flex-direction: column; align-items: flex-start; gap: 12px; padding: 16px; }
        .aop-data-actions .aop-backup-menu { left: 0; right: auto; }
      }
    `);
      const hasPage = addPage(vm, {
        path: DATA_PATH,
        title: () => `${tr("dataManagement")} - ASMR Online`,
        renderInto: (container) => this.mountLive(container)
      });
      if (!hasPage) return;
      addNavItem({
        id: "data",
        label: () => tr("dataManagement"),
        iconSvg: ICONS.data,
        href: DATA_PATH,
        onClick: () => vm.$router.push(DATA_PATH).catch(() => {
        }),
        isActive: () => vm.$route?.path === DATA_PATH,
        after: '[data-aop-nav="history"]',
        badge: () => healthMonitor.badge()
      });
    },
    mountLive(container) {
      this.renderInto(container);
      const stopLocale = onLocaleChange(() => this.renderInto(container));
      /*! 只换掉提示卡片，不重绘整页，免得同步设置里正在填的内容被清掉。 */
      const stopHealth = healthMonitor.onChange(() => {
        const card = healthMonitor.card();
        const existing = container.querySelector("[data-aop-health]");
        if (existing && card) existing.replaceWith(card);
        else if (existing) existing.remove();
        else if (card) container.querySelector(".aop-head")?.after(card);
      });
      return () => {
        stopLocale();
        stopHealth();
      };
    },
    renderInto(container) {
      const row = (hint, actions) => el("div", { class: "aop-data-row" }, [
        el("p", { class: "aop-data-hint" }, hint),
        el("div", { class: "aop-data-actions" }, actions)
      ]);
      const progressCount = Object.keys(progressStore.all()).length;
      const clearProgressButton = el("button", { type: "button", class: "aop-btn aop-data-button", onclick: async () => {
        await progressActions.clearAll(this.vm);
        this.renderInto(container);
      } }, tr("clearProgress"));
      if (!progressCount) clearProgressButton.disabled = true;
      container.replaceChildren(
        el("div", { class: "aop-head" }, el("h1", {}, tr("dataManagement"))),
        ...[healthMonitor.card()].filter(Boolean),
        el("section", { class: "aop-card aop-data-card", "data-aop-data": "" }, [
          row(tr("backupHint"), [
            el("button", { type: "button", class: "aop-btn aop-data-button", "data-aop-backup": "export", onclick: () => backupFeature.download(this.vm) }, tr("exportBackup")),
            el("button", { type: "button", class: "aop-btn aop-data-button", "data-aop-backup": "import", onclick: () => backupFeature.choose(this.vm) }, tr("importBackup"))
          ]),
          /*! 和「字幕标记（N 个）」同样写出数量，没有进度时清除按钮置灰。 */
          row(tr("clearProgressHint", progressCount), clearProgressButton),
          row(tr("clearAllHint"), el("button", {
            type: "button",
            class: "aop-btn aop-data-button aop-data-danger",
            onclick: async () => {
              const syncing = typeof syncFeature !== "undefined" && syncFeature.enabled();
              let localOnly = false;
              if (syncing) {
                const message = tr("clearAllConfirm");
                const result = await uiDialog({
                  message,
                  options: { type: "checkbox", model: [], items: [{ label: tr("clearAllLocalOnly"), value: "local" }] },
                  cancel: { label: tr("cancel"), flat: true },
                  ok: { label: tr("clearAllOk"), color: "negative", flat: true },
                  focus: "cancel"
                });
                if (result === void 0) {
                  if (!pageWindow.confirm(message)) return;
                } else if (!result.ok) return;
                else localOnly = Array.isArray(result.data) && result.data.includes("local");
              } else if (!await uiConfirm(tr("clearAllConfirm"), { ok: tr("clearAllOk"), danger: true })) return;
              if (localOnly) syncFeature.disable();
              historyStore.clear();
              progressStore.clearAll();
              favoritesStore.clear();
              marksStore.clearAll();
              storage.remove(MARK_RETURNS_KEY);
              await clearSoloWorksCache();
              pageWindow.location.reload();
            }
          }, tr("clearAllMenu")))
        ]),
        featureToggles.card()
      );
    }
  };
  /*! 声优/标签/社团目录缓存：按 API 地址和类型隔离，合并并发请求，供数量显示和实体识别共用。 */
  function entityNames(item) {
    return [...new Set([item.name, ...Object.values(item.i18n || {}).map((translation) => translation && translation.name)].filter(Boolean))];
  }
  function workCount(item) {
    const value = item && item.count;
    if (value == null || typeof value === "string" && !value.trim() || typeof value !== "number" && typeof value !== "string") return null;
    const count = Number(value);
    return Number.isFinite(count) && count >= 0 ? Math.floor(count) : null;
  }
  function sortByWorkCount(items, countOf = workCount) {
    return items.map((item, index) => ({ item, index, count: countOf(item) })).sort((a, b) => (b.count == null ? -1 : b.count) - (a.count == null ? -1 : a.count) || a.index - b.index).map(({ item }) => item);
  }
  var COUNT_REFRESH_MS = 5 * 60 * 1e3;
  var entityCatalog = {
    entries: new Map(),
    pending: new Map(),
    listeners: new Set(),
    key(vm, type) {
      return `${getApiBase(vm)}:${type}`;
    },
    get(vm, type) {
      return this.entries.get(this.key(vm, type));
    },
    ingest(vm, type, rows) {
      if (!Array.isArray(rows)) throw new Error("目录数据格式不正确");
      const key = this.key(vm, type);
      if (this.entries.get(key)?.source === rows) return;
      const items = rows.map((row) => ({ id: `site:${row.id}`, siteId: row.id, name: row.name, i18n: row.i18n, aliases: entityNames(row), count: workCount(row) }));
      const byId = new Map(items.map((item) => [String(item.siteId), item]));
      const byName = new Map();
      for (const item of items) for (const name of item.aliases) {
        if (!byName.has(name)) byName.set(name, item);
        else if (byName.get(name)?.siteId !== item.siteId) byName.set(name, null);
      }
      this.entries.set(key, { source: rows, items, byId, byName, updatedAt: Date.now() });
      for (const fn of this.listeners) fn(type);
    },
    find(vm, type, item) {
      const entry = this.get(vm, type);
      if (!entry) return void 0;
      if (item.siteId != null) return entry.byId.get(String(item.siteId));
      return favoriteNames(item).map((name) => entry.byName.get(name)).find(Boolean);
    },
    count(vm, type, item) {
      return this.find(vm, type, item)?.count ?? null;
    },
    async load(vm, type, force = false) {
      const key = this.key(vm, type);
      const cached = this.get(vm, type);
      if (!force && cached && Date.now() - cached.updatedAt < COUNT_REFRESH_MS) return;
      if (this.pending.has(key)) return this.pending.get(key);
      const request = apiGet(vm, `${type === "va" ? "vas" : type === "tag" ? "tags" : "circles"}/`, { fresh: true }).then((rows) => this.ingest(vm, type, rows)).finally(() => this.pending.delete(key));
      this.pending.set(key, request);
      return request;
    },
    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }
  };
  /*! 我的关注页面：负责分组操作和按作品数量展示；页面级刷新定时器、订阅在退出时释放。 */
  var FAVORITES_PATH = "/favorites";
  var favoritesView = {
    tab: "va",
    countErrors: {},
    watchCounts(container) {
      const refresh = (force = false) => {
        if (container.isConnected && pageWindow.document.visibilityState !== "hidden") return this.loadCounts(this.tab, force);
      };
      const timer = setInterval(() => refresh(true), COUNT_REFRESH_MS);
      const onReturn = () => refresh();
      pageWindow.addEventListener("focus", onReturn);
      pageWindow.document.addEventListener("visibilitychange", onReturn);
      return () => {
        clearInterval(timer);
        pageWindow.removeEventListener("focus", onReturn);
        pageWindow.document.removeEventListener("visibilitychange", onReturn);
      };
    },
    loadCounts(type, force = false) {
      delete this.countErrors[type];
      const request = entityCatalog.load(this.vm, type, force);
      this.renderInto(this.container);
      return request.catch(() => {
        this.countErrors[type] = true;
      }).finally(() => {
        if (this.container && this.container.isConnected) this.renderInto(this.container);
      });
    },
    mount(vm) {
      GM_addStyle(`
      .aop-tabs { display: flex; gap: 4px; margin-bottom: 16px; border-bottom: 1px solid rgba(128,128,128,.25); }
      .aop-tab { border: none; background: none; padding: 10px 16px; font-size: 14px; cursor: pointer; color: #888;
        border-bottom: 2px solid transparent; margin-bottom: -1px; }
      .aop-tab.aop-on { color: #1976d2; border-bottom-color: #1976d2; font-weight: 500; }
      .aop-chips { display: flex; flex-wrap: wrap; gap: 10px; }
      .aop-chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 8px 6px 14px; border-radius: 16px;
        background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.2); font-size: 14px; }
      .body--dark .aop-chip { background: #1d1d1d; }
      .aop-chip-name { cursor: pointer; }
      .aop-chip-name:hover { color: #1976d2; }
      .aop-chip-x { border: none; background: none; color: #aaa; cursor: pointer; font-size: 16px; padding: 0 4px; line-height: 1; }
      .aop-chip-x:hover { color: #c10015; }
      .aop-work-count { color: #00897b; font-size: 12px; white-space: nowrap; }
      .body--dark .aop-work-count { color: #80cbc4; }
      .aop-refresh { margin-left: auto; align-self: center; border: none; background: none; color: #aaa; cursor: pointer;
        font-size: 16px; line-height: 1; padding: 6px 8px; border-radius: 50%; }
      .aop-refresh:hover { color: #1976d2; background: rgba(128,128,128,.1); }
      .aop-refresh.aop-loading { cursor: default; }
      @keyframes aop-spin { to { transform: rotate(360deg); } }
      .aop-count-error { color: #c10015; font-size: 13px; margin: -8px 0 12px; }
      .aop-group { margin-bottom: 18px; padding: 12px 14px 14px; border-radius: 6px; border: 1px dashed transparent;
        background: rgba(128,128,128,.06); }
      .aop-group-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
      .aop-group-name { font-size: 16px; font-weight: 500; }
      .aop-group-count { color: #888; font-size: 13px; }
      .aop-group-tools { margin-left: auto; display: flex; gap: 4px; }
      .aop-group-tools button, .aop-add-group { border: none; background: none; color: #888; cursor: pointer; font-size: 13px; padding: 2px 6px; }
      .aop-group-tools button:hover, .aop-add-group:hover { color: #1976d2; }
      .aop-group-empty { color: #999; font-size: 13px; padding: 4px 0; }
      .aop-chip-move { appearance: none; -webkit-appearance: none; border: none; box-shadow: none; color: transparent; text-shadow: none;
        background: transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='m4 6 4 4 4-4' fill='none' stroke='%23999' stroke-width='1.5'/%3E%3C/svg%3E") no-repeat center / 12px 12px;
        font-size: 12px; cursor: pointer; width: 22px; min-width: 22px; max-width: 22px; flex: 0 0 22px; padding: 0;
        opacity: 0; transition: opacity .15s; }
      .aop-chip:hover .aop-chip-move, .aop-chip:focus-within .aop-chip-move { opacity: 1; }
      @media (hover: none), (pointer: coarse) { .aop-chip-move { opacity: 1; } }
      .aop-chip-move option { background: #fff; color: #222; }
      .body--dark .aop-chip-move { color-scheme: dark; }
      .body--dark .aop-chip-move option { background: #1d1d1d; color: #eee; }
    `);
      this.vm = vm;
      try {
        this.tab = storage.get("favorites-tab", "va");
      } catch (err) {
        this.tab = "va";
      }
      const hasPage = addPage(vm, { path: FAVORITES_PATH, title: () => `${tr("following")} - ASMR Online`, renderInto: (container) => this.mountLive(container) });
      if (!hasPage) return;
      const open = () => vm.$router.push(FAVORITES_PATH).catch(() => {
      });
      addNavItem({
        id: "favorites",
        label: () => tr("following"),
        iconSvg: ICONS.star,
        href: FAVORITES_PATH,
        onClick: open,
        isActive: () => vm.$route && vm.$route.path === FAVORITES_PATH,
        after: "/playlists"
      });
      if (typeof GM_registerMenuCommand === "function") GM_registerMenuCommand(tr("following"), open);
    },
    mountLive(container) {
      this.renderInto(container);
      const stopFavorites = favoritesStore.onChange(() => this.renderInto(container));
      const stopCounts = entityCatalog.onChange(() => this.renderInto(container));
      const stopLocale = onLocaleChange(() => this.renderInto(container));
      const stopRefresh = this.watchCounts(container);
      this.loadCounts(this.tab);
      return () => {
        stopFavorites();
        stopCounts();
        stopLocale();
        stopRefresh();
        if (this.container === container) this.container = null;
      };
    },
    renderInto(container) {
      const vm = this.vm;
      this.container = container;
      const data = favoritesStore.all();
      if (!Object.hasOwn(FAVORITE_TYPES, this.tab)) this.tab = "va";
      const tabs = el("div", { class: "aop-tabs" }, Object.keys(FAVORITE_TYPES).map((type2) => el("button", {
        class: `aop-tab${type2 === this.tab ? " aop-on" : ""}`,
        "data-tab": type2,
        onclick: () => {
          this.tab = type2;
          storage.set("favorites-tab", type2);
          this.renderInto(container);
          this.loadCounts(type2);
        }
      }, tr("tab", typeLabel(type2), data[type2].length))));
      const type = this.tab;
      const items = sortByWorkCount(data[type], (item) => entityCatalog.count(vm, type, item));
      const groups = data.groups[type];
      const loading = entityCatalog.pending.has(entityCatalog.key(vm, type));
      const updatedAt = entityCatalog.get(vm, type)?.updatedAt;
      const refreshTitle = loading ? tr("loadingCounts") : tr("refreshCounts", updatedAt ? new Date(updatedAt).toLocaleTimeString(LOCALE_INFO[currentLocale()].tag, { hour: "2-digit", minute: "2-digit" }) : null);
      /*! 右侧操作单独成组：手机上整组挪到分类标签上面一行，不会被横向滚动藏起来。 */
      const actions = el("div", { class: "aop-tab-actions" });
      tabs.append(actions);
      /*! 页面上只有一个“添加”：按名字批量关注，放进默认分组；不用先去作品页点星标。 */
      actions.append(el("button", { class: "aop-add-follow", "data-aop-add-follow": "", title: tr("addTitle"), onclick: () => this.addByNames(type, FAVORITE_TYPES[type].inbox) }, tr("add")));
      /*! 刷新图标：只转图标本身，绕自己的中心匀速转；跨重新渲染接着转，结束时转完这一圈再停。 */
      const refreshIcon = markIcon("refresh");
      refreshIcon.classList.add("aop-refresh-icon");
      const now = Date.now();
      if (loading) {
        if (!this.spinSince) this.spinSince = now;
        refreshIcon.style.animationDelay = `-${(now - this.spinSince) % 1000}ms`;
      } else if (this.spinSince) {
        const angle = (now - this.spinSince) % 1000 / 1000 * 360;
        this.spinSince = 0;
        if (refreshIcon.animate && !pageWindow.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
          refreshIcon.animate([{ transform: `rotate(${angle}deg)` }, { transform: "rotate(360deg)" }], { duration: 250 + (360 - angle) / 360 * 700, easing: "cubic-bezier(.2,.6,.3,1)" });
        }
      }
      actions.append(el("button", {
        class: `aop-refresh${loading ? " aop-loading" : ""}`,
        "data-aop-refresh": "",
        title: refreshTitle,
        "aria-label": refreshTitle,
        ...loading ? { disabled: "", "aria-busy": "true" } : {},
        onclick: () => this.loadCounts(type, true)
      }, refreshIcon));
      const countError = this.countErrors[type] ? el("div", { class: "aop-count-error", role: "status" }, tr("countError")) : null;
      const emptyHint = items.length ? null : tr("followHint", typeNoun(type));
      const body = el("div", { class: "aop-groups" }, groups.map((group) => this.renderGroup(type, group, items.filter((item) => item.group === group), emptyHint, items.length)));
      const addGroup = el("button", {
        class: "aop-add-group",
        onclick: async () => {
          const name = await uiPrompt(tr("newGroupPrompt"));
          if (name && !favoritesStore.addGroup(type, name)) notify(vm, tr("groupNameInvalid"));
        }
      }, tr("newGroup"));
      container.replaceChildren(
        el("div", { class: "aop-head" }, [el("h1", {}, tr("following"))]),
        tabs,
        ...countError ? [countError] : [],
        body,
        addGroup
      );
    },
    /*! 按名字批量关注（分号分隔），放进 group；已关注的移过去。 */
    async addByNames(type, group) {
      const vm = this.vm;
      const text = await uiPrompt(tr("addPrompt", groupName(type, group), typeNoun(type)));
      if (!text) return;
      const names = [...new Set(text.split(/[;；]+/).map((x) => x.trim()).filter(Boolean))];
      const catalog = entityCatalog.get(vm, type);
      const resolved = names.map((name) => {
        const entry = catalog ? entityCatalog.find(vm, type, { name }) : null;
        return entry ? { name, item: { id: entry.id, siteId: entry.siteId, name: entry.name || name, aliases: entry.aliases } } : { name, item: null };
      });
      const missing = catalog ? resolved.filter((r) => !r.item).map((r) => r.name) : [];
      let addMissing = true;
      if (missing.length) addMissing = await uiConfirm(tr("addNotFound", missing.join("、")), { ok: tr("addAnyway") });
      for (const { name, item } of resolved) {
        if (!item && !addMissing && catalog) continue;
        const target = item || { id: name, name };
        if (favoritesStore.has(type, target)) favoritesStore.move(type, favoritesStore.find(type, target).id, group);
        else favoritesStore.add(type, { ...target, group }, { append: true });
      }
    },
    confirmClearGroup(type, group, count) {
      return uiConfirm(tr("confirmClearGroup", groupName(type, group), count, typeNoun(type)), { ok: tr("clearGroup"), danger: true }).then((ok) => {
        if (ok) favoritesStore.clearGroup(type, group);
      });
    },
    confirmDeleteGroup(type, group, count) {
      return uiConfirm(tr("confirmDeleteGroup", group, count, tr("inbox")), { ok: tr("deleteGroup"), danger: true }).then((ok) => {
        if (ok) favoritesStore.removeGroup(type, group);
      });
    },
    confirmUnfollow(type, item) {
      return uiConfirm(tr("confirmUnfollow", item.name), { ok: tr("unfollow"), danger: true }).then((ok) => {
        if (ok) unfollowItem(this.vm, type, item);
      });
    },
    /*! 点组名就地改名：回车或点别处保存，Esc 放弃；名字不行时输入框标红、不保存。 */
    startRename(type, group, nameNode) {
      if (!nameNode.isConnected || nameNode.querySelector("input")) return;
      const input = el("input", { class: "aop-group-name-input", value: group, maxlength: "40", "aria-label": tr("renamePrompt"), spellcheck: "false", autocomplete: "off" });
      let done = false;
      const finish = (save) => {
        if (done) return;
        const name = input.value.trim();
        if (save && name && name !== group && !favoritesStore.renameGroup(type, group, name)) {
          input.setAttribute("aria-invalid", "true");
          input.title = tr("groupNameInvalid");
          input.focus();
          return;
        }
        done = true;
        this.renderInto(this.container);
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); finish(true); }
        else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
      });
      input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
      input.addEventListener("blur", () => {
        if (input.getAttribute("aria-invalid") === "true") finish(false);
        else finish(true);
      });
      nameNode.replaceChildren(input);
      nameNode.classList.add("aop-editing");
      input.focus();
      input.select();
    },
    /*! 关注项的菜单：移到其他分组、取消关注。右键、长按或键盘的菜单键打开。 */
    openItemMenu(type, item, group, chip, point = null) {
      const others = favoritesStore.groups(type).filter((g) => g !== group);
      aopMenu.open(chip, {
        point,
        items: [
          ...others.map((g) => ({ label: tr("moveToNamed", groupName(type, g)), onSelect: () => favoritesStore.move(type, item.id, g) })),
          { label: tr("unfollow"), danger: true, divider: true, onSelect: () => this.confirmUnfollow(type, item) }
        ]
      });
    },
    renderGroup(type, group, items, emptyHint = null, total = 0) {
      const vm = this.vm;
      const isInbox = group === FAVORITE_TYPES[type].inbox;
      const menuItems = [
        ...isInbox ? [] : [{ label: tr("rename"), onSelect: () => this.startRename(type, group, name) }],
        ...items.length ? [{ label: tr("clearGroup"), danger: true, divider: !isInbox, onSelect: () => this.confirmClearGroup(type, group, items.length) }] : [],
        ...isInbox ? [] : [{ label: tr("deleteGroup"), danger: true, divider: !items.length, onSelect: () => this.confirmDeleteGroup(type, group, items.length) }]
      ];
      const name = el("span", {
        class: `aop-group-name${isInbox ? "" : " aop-renamable"}`,
        ...isInbox ? {} : { role: "button", tabindex: "0", title: tr("renameHint") },
        onclick: isInbox ? null : () => this.startRename(type, group, name),
        onkeydown: isInbox ? null : (event) => {
          if (event.target === name && (event.key === "Enter" || event.key === "F2")) { event.preventDefault(); this.startRename(type, group, name); }
        }
      }, groupName(type, group));
      const more = menuItems.length ? el("button", {
        type: "button",
        class: "aop-group-more",
        "data-aop-group-more": "",
        title: tr("groupActions"),
        "aria-label": `${tr("groupActions")}：${groupName(type, group)}`,
        "aria-haspopup": "menu",
        "aria-expanded": "false",
        onclick: () => {
          if (aopMenu.isOpenFor(more)) return aopMenu.close(true);
          aopMenu.open(more, { items: menuItems });
        }
      }, markIcon("more")) : null;
      /*! 只在有鼠标的设备上开拖动；手机上长按要弹菜单，不能让浏览器把长按当成拖动。 */
      const dragEnabled = favoritesStore.groups(type).length > 1 && !!pageWindow.matchMedia?.("(pointer: fine)").matches;
      const chips = items.map((item) => this.renderChip(type, group, item, dragEnabled));
      const card = el("div", {
        class: `aop-group${items.length ? "" : " aop-group-empty-card"}${isInbox && !items.length && total > 0 ? " aop-group-hidden-inbox" : ""}`,
        "data-group": group
      }, [
        el("div", { class: "aop-group-head" }, [name, el("span", { class: "aop-group-count" }, String(items.length)), more]),
        items.length ? el("div", { class: "aop-chips" }, chips) : isInbox && emptyHint ? el("div", { class: "aop-group-empty" }, emptyHint) : null
      ]);
      /*! 拖放：关注项拖到哪个分组的卡片上就移到哪组。 */
      card.addEventListener("dragover", (event) => {
        const drag = this.drag;
        if (!drag || drag.type !== type || drag.group === group) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        card.classList.add("aop-drop-over");
      });
      card.addEventListener("dragleave", (event) => {
        if (!card.contains(event.relatedTarget)) card.classList.remove("aop-drop-over");
      });
      card.addEventListener("drop", (event) => {
        const drag = this.drag;
        card.classList.remove("aop-drop-over");
        if (!drag || drag.type !== type || drag.group === group) return;
        event.preventDefault();
        this.drag = null;
        favoritesStore.move(type, drag.id, group);
      });
      return card;
    },
    renderChip(type, group, item, dragEnabled) {
      const vm = this.vm;
      const entry = entityCatalog.find(vm, type, item);
      const count = entry ? entry.count : null;
      const open = () => {
        vm.$router.push(keywordRoute(type, item.name)).catch(() => {
        });
      };
      const chip = el("span", {
        class: "aop-chip",
        "data-id": String(item.id),
        ...dragEnabled ? { draggable: "true" } : {},
        title: dragEnabled ? tr("chipHint") : favoritesStore.groups(type).length > 1 ? tr("chipHintTouch") : tr("chipHintSingle")
      }, [
        el("span", { class: "aop-chip-name", role: "link", tabindex: "0", onclick: (event) => {
          if (chip.aopSuppressClick) { chip.aopSuppressClick = false; event.preventDefault(); return; }
          open();
        }, onkeydown: (event) => {
          if (event.key === "Enter") { event.preventDefault(); open(); }
          else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) { event.preventDefault(); this.openItemMenu(type, item, group, chip); }
          else if (event.key === "Delete") { event.preventDefault(); this.confirmUnfollow(type, item); }
        } }, localizedEntityName(entry, item.name)),
        el("span", { class: "aop-work-count" }, count == null ? tr("unknown") : tr("works", count)),
        el("button", { type: "button", class: "aop-chip-x", tabindex: "-1", title: tr("unfollow"), "aria-label": `${tr("unfollow")}：${item.name}`, onclick: (event) => {
          event.stopPropagation();
          this.confirmUnfollow(type, item);
        } }, "×")
      ]);
      chip.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        this.openItemMenu(type, item, group, chip, { x: event.clientX, y: event.clientY });
      });
      /*! 长按（手机）：按住 0.5 秒不动就弹菜单，并吞掉松手后的那次点击，免得顺带打开了这个关注。 */
      let press = null;
      chip.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse" || event.button > 0) return;
        const start = { x: event.clientX, y: event.clientY };
        press = { start, timer: setTimeout(() => {
          press = null;
          chip.aopSuppressClick = true;
          setTimeout(() => { chip.aopSuppressClick = false; }, 800);
          if (navigator.vibrate) try { navigator.vibrate(10); } catch (err) {}
          this.openItemMenu(type, item, group, chip, start);
        }, 500) };
      });
      const cancelPress = () => {
        if (press) clearTimeout(press.timer);
        press = null;
      };
      chip.addEventListener("pointermove", (event) => {
        if (press && Math.hypot(event.clientX - press.start.x, event.clientY - press.start.y) > 8) cancelPress();
      });
      chip.addEventListener("pointerup", cancelPress);
      chip.addEventListener("pointercancel", cancelPress);
      if (dragEnabled) {
        chip.addEventListener("dragstart", (event) => {
          cancelPress();
          this.drag = { type, id: item.id, group };
          try {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", item.name);
          } catch (err) {}
          chip.classList.add("aop-chip-dragging");
          chip.closest(".aop-group")?.classList.add("aop-drag-source");
          this.container?.classList.add("aop-dragging");
        });
        chip.addEventListener("dragend", () => {
          this.drag = null;
          chip.classList.remove("aop-chip-dragging");
          if (this.container) {
            this.container.classList.remove("aop-dragging");
            for (const node of this.container.querySelectorAll(".aop-drop-over, .aop-drag-source")) node.classList.remove("aop-drop-over", "aop-drag-source");
          }
        });
      }
      return chip;
    }
  };
  /*! 网站页面关注入口：向作品元数据、目录和搜索菜单补充星标；实体识别与存储交给 entityCatalog 和 favoritesStore。 */
  var favoriteButtons = {
    mount(vm) {
      GM_addStyle(`
      .aop-star { display: inline-flex; align-items: center; justify-content: center; border: none; background: none;
        cursor: pointer; padding: 0 2px; margin: 0 6px 0 -2px; font-size: 18px; line-height: 1; color: #bbb;
        vertical-align: middle; }
      .aop-star .aop-star-icon { display: block; width: 1em; height: 1em; flex: none; pointer-events: none; }
      .aop-star:hover { color: #ffb300; }
      .aop-star.aop-on { color: #ffb300; }
      .aop-star.aop-directory-star { width: 22px; height: 22px; padding: 0; margin: 0 0 0 6px; vertical-align: middle; }
      .aop-directory-star:not(.aop-on) { opacity: 0; }
      .aop-directory-entry:hover .aop-directory-star,
      .aop-directory-entry:focus-within .aop-directory-star { opacity: 1; }
      @media (hover: none), (pointer: coarse) { .aop-star.aop-directory-star { opacity: 1; } }
      .aop-star.aop-search-star { position: relative; flex: none; width: 1em; height: 1em; padding: 0; margin: 0 .15em 0 0; font-size: .9em; }
      .aop-star.aop-search-star:not(.aop-on) { color: inherit; opacity: .75; }
      .aop-star.aop-search-star::after { content: ""; position: absolute; inset: -13px; }
      .aop-star.aop-floating-star { display: inline-flex; align-items: center; justify-content: center; width: .95em; height: .95em;
        padding: 0; margin: 0 .3em 0 0; border: 0; background: none; box-shadow: none; color: #ffb300; font-size: 1em; line-height: 1;
        vertical-align: -.12em; pointer-events: none; flex: none; }
      .aop-star.aop-floating-star:not(.aop-on) { display: none; }
      .q-chip__content > .aop-star.aop-floating-star, .q-chip > .aop-star.aop-floating-star { align-self: center; vertical-align: middle; }
      .aop-follow-menu-item { appearance: none; width: 100%; border: 0; text-align: left;
        font: inherit; color: inherit; background: transparent; }
      .aop-follow-menu-item .q-item__section--avatar { min-width: 36px; }
    `);
      this.vm = vm;
      let scheduled = false;
      const run = () => {
        if (scheduled) return;
        scheduled = true;
        pageWindow.requestAnimationFrame(() => {
          scheduled = false;
          try {
            this.ensure();
          } catch (err) {
            console.error(LOG_PREFIX, "关注按钮", err);
          }
        });
      };
      new MutationObserver(run).observe(pageWindow.document.body, { childList: true, subtree: true, characterData: true });
      favoritesStore.onChange(run);
      onLocaleChange(run);
      run();
    },
    ensure() {
      const route = this.vm.$route || {};
      const page = pageWindow.document.querySelector(".q-page-container");
      if (page) {
        if (/^\/work\//.test(route.path || "")) this.ensureFloatingStars(page);
        directoryView.ensure(this.vm, page, route);
        this.ensureSearchStar(page, route);
      }
      this.ensureMenus();
      this.syncStars();
    },
    star(type, item, extraClass = "") {
      const button = el("button", {
        type: "button",
        class: `aop-star ${extraClass}`.trim(),
        "data-aop-star": type,
        onclick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          let current = button.aopItem;
          let currentType = button.dataset.aopStar;
          if (button.aopAnchor) {
            const anchor = button.aopAnchor;
            const props = componentProps(anchor, (p) => FAVORITE_TYPES[p.searchType]);
            if (!anchor.isConnected || !props || !props.searchContent) return;
            currentType = props.searchType;
            current = this.item(currentType, props.searchContent, anchor);
            favoritesStore.reconcile(currentType, current);
            button.aopItem = current;
            button.dataset.aopStar = currentType;
          }
          if (favoritesStore.has(currentType, current)) {
            unfollowItem(this.vm, currentType, favoritesStore.find(currentType, current));
            this.syncStars();
            return;
          }
          const on = favoritesStore.toggle(currentType, current);
          this.syncStars();
          log(tr("followed", on, current.name));
        }
      });
      button.aopItem = item;
      return button;
    },
    syncStars() {
      const lists = {};
      for (const button of pageWindow.document.querySelectorAll("[data-aop-star]")) {
        const type = button.dataset.aopStar;
        lists[type] = lists[type] || favoritesStore.list(type) || [];
        const on = lists[type].some((item) => sameFavorite(item, button.aopItem));
        const label = tr("starLabel", on, button.aopItem.name);
        if (button.classList.contains("aop-on") === on && button.dataset.aopSynced && button.getAttribute("aria-label") === label) continue;
        button.dataset.aopSynced = "1";
        button.classList.toggle("aop-on", on);
        button.title = on ? tr("unfollow") : tr("follow");
        button.setAttribute("aria-label", label);
        button.setAttribute("aria-pressed", String(on));
        /*! 用 SVG 画星标：字体里的 ★ 在不同系统上高低不一，SVG 才能和文字准确居中。 */
        button.replaceChildren(starIcon(on));
      }
    },
    reconcile(type, item) {
      if (this.reconciledVersion !== favoritesStore.version) {
        this.reconciled = new Set();
        this.reconciledVersion = favoritesStore.version;
      }
      const key = JSON.stringify([type, item.name, item.siteId ?? null, item.aliases || []]);
      if (this.reconciled.has(key)) return;
      this.reconciled.add(key);
      favoritesStore.reconcile(type, item);
    },
    item(type, name, anchor) {
      const item = favoriteItem(findMetadata(anchor), type, name);
      if (item.siteId != null) return item;
      let entry;
      if (DIRECTORY_TYPES[this.vm.$route?.path] === type) {
        for (let comp = anchor.__vue__; comp && comp.$el === anchor; comp = comp.$parent) {
          if (comp.$vnode?.key != null) entry = entityCatalog.get(this.vm, type)?.byId.get(String(comp.$vnode.key));
          if (entry) break;
        }
      }
      entry = entry || entityCatalog.find(this.vm, type, item);
      return entry ? { ...item, id: entry.id, siteId: entry.siteId, aliases: entry.aliases } : item;
    },
    /*! 作品页的星标只表示「已关注」，放在纸片文字前面；关注和取消关注用网站点开标签后的菜单。 */
    starHost(anchor) {
      const chip = anchor.matches(".q-chip") ? anchor : anchor.querySelector(".q-chip");
      return chip?.querySelector(":scope > .q-chip__content") || chip || anchor;
    },
    ensureFloatingStars(page) {
      for (const button of page.querySelectorAll(".aop-floating-star")) {
        const anchor = button.aopAnchor;
        const props = anchor && componentProps(anchor, (p) => FAVORITE_TYPES[p.searchType]);
        if (!props || !props.searchContent || !anchor.contains(button) || button.parentElement !== this.starHost(anchor)) {
          button.remove();
          if (anchor && anchor.classList.contains("aop-meta-anchor")) anchor.classList.toggle("aop-meta-anchor", false);
        }
      }
      for (const node of page.querySelectorAll("*")) {
        const props = componentProps(node, (p) => FAVORITE_TYPES[p.searchType]);
        if (!props || !props.searchContent) continue;
        const type = props.searchType;
        const item = this.item(type, props.searchContent, node);
        this.reconcile(type, item);
        if (!node.classList.contains("aop-meta-anchor")) node.classList.toggle("aop-meta-anchor", true);
        const host = this.starHost(node);
        let button = [...host.children].find((child) => child.classList.contains("aop-floating-star"));
        if (!button) {
          button = this.star(type, item, "aop-floating-star");
          button.tabIndex = -1;
          button.setAttribute("aria-hidden", "true");
          host.prepend(button);
        }
        button.aopAnchor = node;
        button.aopItem = item;
        button.dataset.aopStar = type;
      }
    },
    ensureMenus() {
      for (const menu of pageWindow.document.querySelectorAll(".q-menu")) {
        const context = searchMenuContext(menu);
        const list = menu.querySelector(".q-list");
        if (!context || !list) {
          for (const old of menu.querySelectorAll("[data-aop-follow-menu]")) old.remove();
          continue;
        }
        renameFilterItem(list);
        const { searchType: type, searchContent: name } = context.owner.$props;
        const item = this.item(type, name, context.owner.$el);
        this.reconcile(type, item);
        let action = list.querySelector("[data-aop-follow-menu]");
        if (!action) {
          action = el("button", {
            type: "button",
            role: "menuitem",
            "data-aop-follow-menu": type,
            class: "q-item q-item-type row no-wrap q-item--clickable q-link cursor-pointer q-focusable q-hoverable aop-follow-menu-item",
            onclick: (event) => {
              event.preventDefault();
              const current = searchMenuContext(menu);
              if (!current) return;
              const props = current.owner.$props;
              const target = this.item(props.searchType, props.searchContent, current.owner.$el);
              favoritesStore.reconcile(props.searchType, target);
              if (favoritesStore.has(props.searchType, target)) {
                unfollowItem(this.vm, props.searchType, favoritesStore.find(props.searchType, target));
              } else {
                const on2 = favoritesStore.toggle(props.searchType, target);
                log(tr("followed", on2, target.name));
              }
              if (typeof current.controller.hide === "function") {
                event.stopPropagation();
                current.controller.hide(event);
              }
            }
          }, [
            el("span", { class: "q-item__section column q-item__section--avatar q-item__section--side justify-center" }, el("i", { class: "q-icon material-icons aop-follow-menu-icon", "aria-hidden": "true" })),
            el("span", { class: "q-item__section column q-item__section--main justify-center aop-follow-menu-label" })
          ]);
          list.append(action);
        }
        action.aopItem = item;
        action.dataset.aopFollowMenu = type;
        const on = favoritesStore.has(type, item);
        const label = tr("followMenu", on, typeNoun(type));
        const icon = action.querySelector(".aop-follow-menu-icon");
        const text = action.querySelector(".aop-follow-menu-label");
        if (icon.textContent !== (on ? "star" : "star_border")) icon.textContent = on ? "star" : "star_border";
        if (text.textContent !== label) text.textContent = label;
        action.setAttribute("aria-label", `${label}${currentLocale() === "en" ? ": " : "："}${name}`);
      }
    },
    ensureSearchStar(page, route) {
      const keyword = route.path === "/works" && route.query && route.query.keyword;
      const match = typeof keyword === "string" && keyword.trim().match(/^\$(va|tag|circle):([^$]+)\$$/);
      const existing = page.querySelector(".aop-search-star");
      const key = match ? `${match[1]}:${match[2]}` : null;
      if (existing && existing.dataset.key === key) return;
      if (existing) existing.remove();
      if (!match) return;
      const chip = page.querySelector("h1.text-h5 > span.inline-block .q-chip__content");
      if (!chip) return;
      const [, type, name] = match;
      const star = this.star(type, { id: name, name }, "aop-search-star");
      star.dataset.key = key;
      /*! 放进标签框里、名字前面，和作品页的标签一样，星标、名字和 × 是一个整体，不会被拆到两行。 */
      chip.prepend(star);
    }
  };
  var DIRECTORY_TYPES = { "/vas": "va", "/tags": "tag", "/circles": "circle" };
  var directoryView = {
    bindings: new WeakMap(),
    owner(page, type) {
      const seen = new Set();
      for (const node of [page, ...page.querySelectorAll("*")]) {
        for (let comp = node.__vue__; comp && !seen.has(comp); comp = comp.$parent) {
          seen.add(comp);
          const restrict = comp.$props && comp.$props.restrict;
          if (DIRECTORY_TYPES[`/${restrict}`] === type && Array.isArray(comp.items)) return comp;
        }
      }
      return null;
    },
    ensure(vm, page, route) {
      const type = DIRECTORY_TYPES[route.path];
      if (!type) return;
      const owner = this.owner(page, type);
      const viewport = page.querySelector(".q-virtual-scroll");
      if (!owner || !viewport) return;
      let state = this.bindings.get(owner);
      if (!state) {
        state = { type, source: null };
        this.bindings.set(owner, state);
      }
      if (state.type !== type) {
        state.waiting = owner.items === state.source;
        state.oldSource = owner.items;
        state.type = type;
        state.sortedSource = null;
      }
      if (state.waiting && owner.items === state.oldSource) {
        for (const star of page.querySelectorAll(".aop-directory-star")) star.remove();
        return;
      }
      state.waiting = false;
      if (state.sortedSource !== owner.items) {
        const ordered = sortByWorkCount(owner.items);
        if (ordered.some((item, index) => item !== owner.items[index])) {
          owner.items = ordered;
          viewport.scrollTop = 0;
        }
        state.sortedSource = owner.items;
      }
      state.source = owner.items;
      if (owner.items.length) entityCatalog.ingest(vm, type, owner.items);
      for (const node of page.querySelectorAll("*")) {
        const props = componentProps(node, (p) => p.searchType === type && p.searchContent);
        if (!props) continue;
        const label = node.querySelector(".q-item__label");
        if (!label) continue;
        const item = favoriteButtons.item(type, props.searchContent, node);
        favoriteButtons.reconcile(type, item);
        let star = label.querySelector(".aop-directory-star");
        if (!star) {
          star = favoriteButtons.star(type, item, "aop-directory-star");
          label.append(star);
        }
        star.aopAnchor = node;
        star.aopItem = item;
        star.dataset.aopStar = type;
        if (!node.classList.contains("aop-directory-entry")) node.classList.toggle("aop-directory-entry", true);
      }
    }
  };
  /*! 网站标签菜单里的“过滤”其实是把标签追加到当前搜索，容易看成排除，改叫“筛选”。只改文字，不动点击。 */
  function renameFilterItem(list) {
    const walker = list.ownerDocument.createTreeWalker(list, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (/^[^\p{L}\p{N}]*过滤\s*$/u.test(node.data)) node.data = node.data.replace("过滤", "筛选");
    }
  }
  function searchMenuContext(menu) {
    for (const node of [menu, ...menu.querySelectorAll("*")]) {
      let controller = null;
      for (let comp = node.__vue__; comp; comp = comp.$parent) {
        if (comp.$options && comp.$options.name === "QMenu") controller = comp;
        const props = comp.$props;
        if (controller && props && FAVORITE_TYPES[props.searchType] && typeof props.searchContent === "string" && props.searchContent) {
          if (comp._isDestroyed || !comp.$el || !comp.$el.isConnected) return null;
          return { owner: comp, controller };
        }
      }
    }
    return null;
  }
  function componentProps(node, test) {
    for (let comp = node.__vue__; comp && comp.$el === node; comp = comp.$parent) {
      if (comp.$props && test(comp.$props)) return comp.$props;
    }
    return null;
  }
  function findMetadata(node) {
    for (let n = node; n; n = n.parentElement) {
      const props = componentProps(n, (p) => p.metadata);
      if (props) return props.metadata;
    }
    return null;
  }
  function favoriteItem(metadata, type, name) {
    const list = !metadata ? [] : type === "circle" ? [metadata.circle].filter(Boolean) : metadata[type === "va" ? "vas" : "tags"] || [];
    const found = list.find((entry) => entityNames(entry).includes(name));
    return { id: found && found.id != null ? `site:${found.id}` : name, name, ...found ? { siteId: found.id, aliases: entityNames(found) } : {} };
  }
  var favoritesFeature = {
    name: "favorites",
    init(vm) {
      storage.remove("favorites-sort");
      storage.remove("directory-sort");
      favoritesView.mount(vm);
      favoriteButtons.mount(vm);
    }
  };
  /*! 原站收藏夹移出确认：捕获阶段拦住原点击，确认后只向仍存在的作品卡片发送一次 delete。 */
  function playlistRemoveButton(node) {
    for (let n = node; n && n.classList; n = n.parentElement) {
      if (!n.classList.contains("like-btn")) continue;
      const icon = n.querySelector(".q-icon");
      return icon && icon.textContent.trim() === "playlist_remove" ? n : null;
    }
    return null;
  }
  function playlistRemoveCard(button) {
    for (const node of [button, ...button.querySelectorAll("*")]) {
      for (let comp = node.__vue__; comp; comp = comp.$parent) {
        if (comp.$props && "showDeleteBtn" in comp.$props) return comp;
      }
    }
    return null;
  }
  var playlistRemoveGuard = {
    vm: null,
    confirm(message, onOk, title = tr("playlistRemoveTitle")) {
      const q = this.vm && this.vm.$q;
      if (q && typeof q.dialog === "function") {
        q.dialog({
          title,
          message,
          cancel: { label: tr("cancel"), flat: true },
          ok: { label: tr("playlistRemoveOk"), color: "negative", flat: true },
          focus: "cancel"
        }).onOk(onOk);
      } else if (pageWindow.confirm(message)) {
        onOk();
      }
    },
    onClick(event) {
      const button = playlistRemoveButton(event.target);
      if (!button) return;
      const card = playlistRemoveCard(button);
      if (!card) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const metadata = card.$props.metadata;
      this.confirm(tr("playlistRemoveConfirm", metadata && metadata.source_id), () => {
        if (!card._isDestroyed) card.$emit("delete");
      });
    },
    label(root = pageWindow.document) {
      const hint = tr(playlistPicker.state ? "playlistPickCard" : "playlistRemoveHint");
      for (const node of root.querySelectorAll(".like-btn")) {
        if (playlistRemoveButton(node) !== node) continue;
        if (node.getAttribute("title") !== hint) node.setAttribute("title", hint);
        if (node.getAttribute("aria-label") !== hint) node.setAttribute("aria-label", hint);
      }
    }
  };
  /*! 批量移出：在自己的收藏夹页进入选择状态，点作品来选，确认一次后一起移出。
   * 网站的卡片只加属性、不塞节点，它重画时不会丢也不会乱；操作按钮盖在顶栏上，收藏夹页的顶栏本来就空着。
   * 已选的作品按 id 记着，翻页、在收藏夹里搜索都不丢；离开这个收藏夹就清空。 */
  var PLAYLIST_REMOVE_BATCH = 50;
  var PLAYLIST_READ_SIZE = 96;
  var playlistPicker = {
    vm: null,
    /*! 没在选择时是 null；选择时是 { owner, id, picked: Map(作品 id → RJ 号), allFor, busy }。 */
    state: null,
    bar: null,
    /*! 收藏夹页外面套着 keep-alive，和列表页一样从最里层的组件找起。 */
    owner() {
      const main = pageWindow.document.getElementById("mainContent");
      let comp = main?.parentElement?.__vue__;
      while (comp?._vnode?.componentInstance) comp = comp._vnode.componentInstance;
      for (; comp; comp = comp.$parent) {
        if (comp.$options?.name !== "Playlist") continue;
        const usable = Array.isArray(comp.works) && comp.pagination && typeof comp.requestPlaylistWorks === "function" && typeof comp.$axios?.post === "function";
        return usable && !comp._isDestroyed ? comp : null;
      }
      return null;
    },
    cards(owner) {
      const list = [];
      for (const button of owner.$el.querySelectorAll("#mainContent .like-btn")) {
        const card = playlistRemoveButton(button) === button && playlistRemoveCard(button);
        if (card?.$props.metadata?.id != null) list.push({ card, button, work: card.$props.metadata });
      }
      return list;
    },
    start(owner) {
      this.state = { owner, id: owner.playlistID, picked: new Map(), allFor: null, busy: null };
      this.sync();
    },
    stop() {
      this.state = null;
      this.sync();
    },
    toggle(work) {
      const { state } = this;
      if (state.picked.has(work.id)) {
        state.picked.delete(work.id);
        state.allFor = null;
      } else state.picked.set(work.id, work.source_id);
      this.sync();
    },
    /*! “全选”按钮依次是：本页 → 整个收藏夹（不止一页时）→ 全不选。在收藏夹里搜索时，“整个”指搜到的全部。 */
    allStep() {
      const { owner, picked, allFor } = this.state;
      if (!owner.works.every((work) => picked.has(work.id))) return "page";
      if (!picked.size) return "page";
      const total = owner.pagination.totalCount || 0;
      return total > owner.works.length && allFor !== (owner.keyword || "") ? "all" : "none";
    },
    async pickAll() {
      const { state } = this;
      const { owner, picked } = state;
      const step = this.allStep();
      if (step === "page") for (const work of owner.works) picked.set(work.id, work.source_id);
      if (step === "none") {
        picked.clear();
        state.allFor = null;
      }
      if (step === "all") {
        const keyword = owner.keyword || "";
        state.busy = tr("playlistPickLoading");
        this.sync();
        try {
          for (const work of await this.readAll(owner, state, keyword)) picked.set(work.id, work.source_id);
          state.allFor = keyword;
        } catch (err) {
          console.error(LOG_PREFIX, "读取整个收藏夹失败", err);
          if (this.state === state) notify(this.vm, tr("playlistPickLoadFailed"));
        }
        state.busy = null;
      }
      this.sync();
    },
    async readAll(owner, state, keyword) {
      const found = new Map();
      for (let page = 1, last = 1; page <= last; page++) {
        const query = { id: state.id, page, pageSize: PLAYLIST_READ_SIZE };
        const { data } = keyword ? await owner.$axios.post("/api/playlist/get-playlist-works-by-keyword", {
          ...query, keyword, orderBy: "create_date", sort: "desc", subtitlesOnly: false,
          localSubtitledWorks: owner.localSubtitledWorks || [], includeTranslationWorks: true
        }) : await owner.$axios.get("/api/playlist/get-playlist-works", { params: query });
        if (this.state !== state) return [];
        for (const work of data.works) found.set(work.id, work);
        /*! 按服务器实际给的每页数量算页数，它要是不认 96 也不会漏。 */
        last = Math.ceil(data.pagination.totalCount / (data.pagination.pageSize || PLAYLIST_READ_SIZE));
        if (!data.works.length) break;
      }
      return found.values();
    },
    confirmRemove() {
      const { state } = this;
      const works = [...state.picked];
      if (!works.length || state.busy) return;
      const shown = new Set(state.owner.works.map((work) => work.id));
      const hidden = works.filter(([id]) => !shown.has(id)).length;
      const codes = works.slice(0, 3).map(([id, code]) => code || String(id));
      playlistRemoveGuard.confirm(tr("playlistPickConfirm", state.owner.playlistName, codes, works.length, hidden), () => {
        if (this.state === state && !state.busy) this.remove(state, works.map(([id]) => id));
      }, tr("playlistPickTitle", works.length));
    },
    async remove(state, ids) {
      const { owner, picked } = state;
      const send = (works) => owner.$axios.post("/api/playlist/remove-works-from-playlist", { id: state.id, works });
      let done = 0;
      const mark = (works) => {
        done += works.length;
        for (const id of works) picked.delete(id);
        state.busy = tr("playlistPickRemoving", done, ids.length);
        this.sync();
      };
      state.busy = tr("playlistPickRemoving", 0, ids.length);
      this.sync();
      try {
        for (let at = 0; at < ids.length; at += PLAYLIST_REMOVE_BATCH) {
          const batch = ids.slice(at, at + PLAYLIST_REMOVE_BATCH);
          try {
            await send(batch);
            mark(batch);
          } catch (err) {
            /*! 断网、登录过期、被限流时再试也没用，直接停；其余情况可能只是其中一部有问题，拆开一部部移。 */
            const status = err?.response?.status;
            if (!status || [401, 403, 429].includes(status) || batch.length === 1) throw err;
            for (const id of batch) {
              try {
                await send([id]);
                mark([id]);
              } catch (one) {
                if (!one?.response || [401, 403, 429].includes(one.response.status)) throw one;
                console.error(LOG_PREFIX, "移出收藏夹失败", id, one);
              }
            }
          }
        }
      } catch (err) {
        console.error(LOG_PREFIX, "批量移出中断", err);
      }
      state.busy = null;
      state.allFor = null;
      const left = ids.length - done;
      notify(this.vm, left ? tr("playlistPickPartial", done, left) : tr("playlistPickDone", done));
      if (this.state === state) left ? this.sync() : this.stop();
      this.refresh(state);
    },
    /*! 移出后重新读当前页，后面的作品会补上来；当前页已经不存在时跳到最后一页。 */
    refresh({ owner, id }) {
      if (owner._isDestroyed || owner._inactive || owner.playlistID !== id) return;
      let loading = false;
      const unwatch = owner.$watch("loading", (value) => {
        if (value) loading = true;
        if (value || !loading) return;
        unwatch();
        const { totalCount, pageSize } = owner.pagination;
        const last = Math.max(1, Math.ceil(totalCount / (pageSize || owner.pageSize)));
        if (!owner.works.length && owner.page > last && !owner._inactive && owner.playlistID === id) owner.page = last;
      });
      owner.requestPlaylistWorks();
    },
    onClick(event) {
      const { state } = this;
      const node = event.target;
      if (!state || !node.closest || !state.owner.$el.contains(node)) return;
      const hit = this.cards(state.owner).find(({ card }) => card.$el.contains(node));
      if (!hit) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!state.busy) this.toggle(hit.work);
    },
    makeButton(icon, text, onClick) {
      return el("button", { type: "button", class: "aop-pick-btn", onclick: onClick }, [
        icon && el("i", { class: "material-icons", "aria-hidden": "true" }, icon),
        text ? el("span") : null
      ]);
    },
    makeBar() {
      const exit = this.makeButton("close", false, () => this.stop());
      const all = this.makeButton(null, true, () => this.pickAll());
      const remove = this.makeButton("playlist_remove", true, () => this.confirmRemove());
      const count = el("span", { class: "aop-pick-count", role: "status" });
      const node = el("div", { class: "aop-pick-bar", role: "toolbar" }, [exit, count, all, remove]);
      return { node, exit, all, remove, count };
    },
    syncEntry(owner) {
      const doc = pageWindow.document;
      let entry = doc.querySelector(".aop-pick-entry");
      /*! 编辑、删除按钮那一行只有收藏夹的主人才有。 */
      const row = owner?.createdByMe && [...owner.$el.querySelector(".q-card")?.querySelectorAll(".q-btn") || []].pop()?.parentElement;
      const empty = owner && !this.state && !owner.loading && !owner.works.length && !owner.keyword;
      if (!row || empty) return entry?.remove();
      if (!entry) {
        entry = el("button", { type: "button", class: "aop-pick-entry", onclick: () => {
          if (this.state) return this.stop();
          const current = this.owner();
          if (current) this.start(current);
        } }, el("i", { class: "material-icons", "aria-hidden": "true" }, "playlist_remove"));
      }
      if (entry.parentElement !== row || row.lastElementChild !== entry) row.append(entry);
      const label = tr("playlistPick");
      if (entry.title !== label) {
        entry.title = label;
        entry.setAttribute("aria-label", label);
      }
      const pressed = String(Boolean(this.state));
      if (entry.getAttribute("aria-pressed") !== pressed) entry.setAttribute("aria-pressed", pressed);
    },
    syncBar() {
      const toolbar = this.state && pageWindow.document.querySelector(".q-header .q-toolbar");
      if (!toolbar) return this.bar?.node.remove();
      const bar = this.bar || (this.bar = this.makeBar());
      if (bar.node.parentElement !== toolbar) toolbar.append(bar.node);
      const { picked, busy, owner } = this.state;
      const step = this.allStep();
      const text = (node, value) => {
        if (node.textContent !== value) node.textContent = value;
      };
      text(bar.count, busy || tr("playlistPickCount", picked.size));
      text(bar.all.lastElementChild, step === "page" ? tr("playlistPickPage") : step === "all" ? tr("playlistPickAll", owner.pagination.totalCount) : tr("playlistPickNone"));
      text(bar.remove.lastElementChild, tr("playlistRemoveOk"));
      bar.exit.title = tr("playlistPickExit");
      bar.exit.setAttribute("aria-label", bar.exit.title);
      bar.all.disabled = Boolean(busy) || !owner.works.length;
      bar.remove.disabled = Boolean(busy) || !picked.size;
    },
    sync() {
      const owner = this.owner();
      /*! 换到别的页面或别的收藏夹就退出选择；正在移出的那一批不受影响，会移完。 */
      if (this.state && (this.state.owner !== owner || owner.playlistID !== this.state.id || !owner.createdByMe)) this.state = null;
      const { state } = this;
      this.syncEntry(owner);
      this.syncBar();
      if (!owner) return;
      owner.$el.toggleAttribute("data-aop-picking", Boolean(state));
      for (const { card, button, work } of this.cards(owner)) {
        const on = Boolean(state?.picked.has(work.id));
        if (card.$el.hasAttribute("data-aop-picked") !== on) card.$el.toggleAttribute("data-aop-picked", on);
        if (state) {
          button.setAttribute("role", "checkbox");
          button.setAttribute("aria-checked", String(on));
        } else if (button.hasAttribute("role")) {
          button.removeAttribute("role");
          button.removeAttribute("aria-checked");
        }
      }
      playlistRemoveGuard.label();
    },
    init(vm) {
      this.vm = vm;
      GM_addStyle(`
      /*! 入口照着网站旁边的圆形图标按钮做，尺寸、颜色都一样。 */
      .aop-pick-entry { display: inline-flex; align-items: center; justify-content: center; width: 42px; height: 42px; padding: 0; border: 0;
        border-radius: 50%; background: none; color: inherit; vertical-align: middle; cursor: pointer; -webkit-tap-highlight-color: transparent; }
      .aop-pick-entry .material-icons { font-size: 24px; }
      .aop-pick-entry:hover { background: rgba(127, 127, 127, .15); }
      .aop-pick-entry[aria-pressed="true"] { color: var(--q-color-primary, #1976d2); }
      .body--dark .aop-pick-entry[aria-pressed="true"] { color: #90caf9; }
      .q-header .q-toolbar:has(> .aop-pick-bar) { position: relative; }
      .aop-pick-bar { position: absolute; inset: 0; z-index: 1; display: flex; align-items: center; gap: 4px; padding: 0 12px;
        background: var(--q-color-primary, #1976d2); color: #fff; font-size: 14px; }
      .body--dark .aop-pick-bar { background: var(--q-color-dark, #1d1d1d); }
      .aop-pick-count { flex: 1; min-width: 0; padding: 0 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 16px; }
      .aop-pick-btn { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 6px; min-width: 40px; height: 40px; padding: 0 10px;
        border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; font-weight: 500; white-space: nowrap; cursor: pointer; -webkit-tap-highlight-color: transparent; }
      .aop-pick-btn .material-icons { font-size: 24px; }
      .aop-pick-btn:hover { background: rgba(255, 255, 255, .15); }
      .aop-pick-btn:disabled { opacity: .5; background: none; cursor: default; }
      .aop-pick-entry:focus-visible, .aop-pick-btn:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
      /*! 选择时整张卡片都能点，右上角的红色按钮换成勾选框。 */
      [data-aop-picking] #mainContent .q-card { cursor: pointer; }
      [data-aop-picking] #mainContent .q-card * { cursor: inherit; }
      [data-aop-picking] #mainContent .like-btn .q-chip { background: rgba(0, 0, 0, .6) !important; }
      [data-aop-picking] #mainContent .like-btn .q-icon { width: 24px; height: 24px; font-size: 0 !important; }
      [data-aop-picking] #mainContent .like-btn .q-icon::before { content: "check_box_outline_blank"; font-size: 24px; }
      [data-aop-picking] #mainContent [data-aop-picked] .like-btn .q-chip { background: var(--q-color-primary, #1976d2) !important; }
      [data-aop-picking] #mainContent [data-aop-picked] .like-btn .q-icon::before { content: "check_box"; }
      [data-aop-picking] #mainContent [data-aop-picked] { outline: 3px solid var(--q-color-primary, #1976d2); }
      .body--dark [data-aop-picking] #mainContent [data-aop-picked] { outline-color: #90caf9; }
      @media (max-width: 700px) {
        .aop-pick-bar { gap: 0; padding: 0 4px; }
        .aop-pick-count { padding: 0 4px; font-size: 15px; }
        .aop-pick-btn { padding: 0 8px; }
      }
    `);
      pageWindow.document.addEventListener("click", (event) => this.onClick(event), true);
    }
  };
  /*! 熄屏连播：网站换下一条时先停下再换地址。Android 版 Firefox 一看到停了就撤掉后台播放用的前台服务，
   * 熄屏时系统又不准它重新开，过几分钟手机深度休眠时 Firefox 会被整个冻结、断音。
   * 这里把网站的播放状态同步到 navigator.mediaSession.playbackState：声明为 playing 时，
   * 浏览器按“播放中”处理，即使这一刻没有音频在放。一条自然播完、网站要接着放下一条的空档里保持 playing，
   * 等下一条真正开播；用户暂停、最后一条放完或等太久没接上，才标成 paused。 */
  var CONTINUE_GAP_MS = 6e4;
  var backgroundPlaybackFeature = {
    name: "background-playback",
    init(vm) {
      const session = pageWindow.navigator.mediaSession;
      if (!session || !("playbackState" in session)) return;
      const store = vm.$store;
      let gapTimer = null;
      const set = (state) => {
        clearTimeout(gapTimer);
        gapTimer = null;
        try {
          if (session.playbackState !== state) session.playbackState = state;
        } catch (err) {
          console.error(LOG_PREFIX, "设置 mediaSession.playbackState 失败", err);
        }
      };
      const media = () => {
        const list = pageWindow.document.querySelectorAll("audio");
        return list.length === 1 ? list[0] : null;
      };
      /*! 网站在一条放完时先提交 ON_PAUSE，再提交 NEXT_TRACK；这时音频停在结尾，队列序号还是刚放完的那一条。 */
      const endedNaturally = (player) => {
        const audio = media();
        if (audio && (audio.ended || audio.duration > 0 && audio.currentTime >= audio.duration - 1)) return true;
        return player.duration > 0 && player.currentTime >= player.duration - 1;
      };
      const hasNext = (player) => {
        if ((player.playMode?.name || "order") !== "order") return true;
        return player.queueIndex < (player.queue?.length || 0) - 1;
      };
      store.subscribe((mutation, state) => {
        const player = state.AudioPlayer;
        if (mutation.type === "AudioPlayer/ON_PLAY") set("playing");
        else if (mutation.type === "AudioPlayer/EMPTY_QUEUE") set("none");
        else if (mutation.type === "AudioPlayer/ON_PAUSE") {
          if (session.playbackState !== "playing" || !endedNaturally(player) || !hasNext(player)) return set("paused");
          clearTimeout(gapTimer);
          gapTimer = setTimeout(() => {
            gapTimer = null;
            if (!store.state.AudioPlayer.playing) set("paused");
          }, CONTINUE_GAP_MS);
        }
      });
      if (store.state.AudioPlayer.playing) set("playing");
    }
  };
  var playlistRemoveFeature = {
    name: "playlist-remove-guard",
    init(vm) {
      playlistRemoveGuard.vm = vm;
      /*! 选择时的点击要先拦下，所以批量移出排在单部移出前面。 */
      playlistPicker.init(vm);
      pageWindow.document.addEventListener("click", (event) => playlistRemoveGuard.onClick(event), true);
      const label = () => {
        playlistRemoveGuard.label();
        playlistPicker.sync();
      };
      vm.$watch("$route", () => vm.$nextTick(label));
      label();
      new MutationObserver(throttleFrame(label)).observe(pageWindow.document.body, { childList: true, subtree: true });
      onLocaleChange(label);
    }
  };
  /*! 为原站播放器按钮补充原生悬停提示和无障碍名称；仅识别 AudioPlayer/AudioPlayerClassic 内的按钮。 */
  var PLAY_MODE_ICONS = new Set(["playlist_play", "repeat", "repeat_one", "shuffle"]);
  function playerButtonContext(button) {
    let icon = null;
    for (let component = button.__vue__; component; component = component.$parent) {
      if (component._isDestroyed) return null;
      if (component.$el === button && typeof component.$props?.icon === "string") icon = component.$props.icon;
      if (["AudioPlayer", "AudioPlayerClassic"].includes(component.$options?.name)) {
        return { player: component, icon: icon || button.querySelector(".q-icon")?.textContent.trim() };
      }
    }
    return null;
  }
  var playerHintsFeature = {
    name: "player-hints",
    label(button) {
      const context = playerButtonContext(button);
      if (!context) return null;
      const { player, icon } = context;
      if (icon === "queue_music") return tr("playerQueue");
      if (PLAY_MODE_ICONS.has(icon)) {
        const mode = player.playMode?.name || this.vm.$store.state.AudioPlayer.playMode?.name || "order";
        const names = tr("playerModeNames");
        return tr("playerModeHint", names[mode] || names.order);
      }
      if (icon === "picture_in_picture_alt") {
        const mode = player.subtitleDisplayMode || this.vm.$store.state.AudioPlayer.subtitleDisplayMode;
        return tr(mode === "pip" ? "playerInlineSubtitles" : "playerDesktopSubtitles");
      }
      if (icon === "subtitles") {
        const track = player.currentPlayingFile || currentTrack(this.vm.$store.state);
        return tr(track?.availableLyrics?.length ? "playerSelectSubtitles" : "playerLoadSubtitles");
      }
      if (icon === "more_horiz") return tr("playerMoreActions");
      return null;
    },
    update(button) {
      const label = this.label(button);
      if (!label) return;
      if (button.getAttribute("title") !== label) button.setAttribute("title", label);
      if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
    },
    init(vm) {
      this.vm = vm;
      const doc = pageWindow.document;
      const ensure = () => {
        for (const button of doc.querySelectorAll(".q-btn")) this.update(button);
      };
      let scheduled = false;
      const schedule = () => {
        if (scheduled) return;
        scheduled = true;
        pageWindow.requestAnimationFrame(() => {
          scheduled = false;
          ensure();
        });
      };
      new MutationObserver(schedule).observe(doc.body, { childList: true, subtree: true, characterData: true });
      vm.$store.subscribe((mutation) => {
        if (["AudioPlayer/CHANGE_PLAY_MODE", "AudioPlayer/SET_SUBTITLE_DISPLAY_MODE"].includes(mutation.type)) schedule();
      });
      const updateHovered = (event) => {
        const button = event.target?.closest?.(".q-btn");
        if (button) this.update(button);
      };
      doc.addEventListener("mouseover", updateHovered, true);
      doc.addEventListener("focusin", updateHovered, true);
      onLocaleChange(ensure);
      ensure();
    }
  };
  /*! 原站命名修正：覆盖 i18n 文案、侧栏图标和页面标题，不改网站数据字段或接口。 */
  var nativeNavigationIcons = null;
  /*! 页面变动很频繁（字幕条每句都会变），整页监听的回调每帧最多跑一次。 */
  function throttleFrame(fn) {
    let scheduled = false;
    return () => {
      if (scheduled) return;
      scheduled = true;
      pageWindow.requestAnimationFrame(() => {
        scheduled = false;
        fn();
      });
    };
  }
  function syncNativeIcons() {
    const marks = [...pageWindow.document.querySelectorAll('a.q-item[href$="/favourites"] .q-icon')];
    const collections = [...pageWindow.document.querySelectorAll('a.q-item[href$="/playlists"] .q-icon')];
    if (!nativeNavigationIcons) {
      if (!marks[0]?.innerHTML.trim() || !collections[0]?.innerHTML.trim()) return;
      nativeNavigationIcons = { favourites: collections[0].innerHTML, playlists: marks[0].innerHTML };
    }
    for (const [path, icons] of [["favourites", marks], ["playlists", collections]]) {
      for (const icon of icons) {
        if (icon.innerHTML !== nativeNavigationIcons[path]) icon.innerHTML = nativeNavigationIcons[path];
        icon.setAttribute("data-aop-native-icon", path);
      }
    }
  }
  var SITE_RENAMES = {
    "zh-CN": {
      sidebar: { playlists: "收藏夹", myFavourites: "我的标记" },
      playlist: {
        addToPlaylist: "加入收藏夹",
        createPlaylist: "新建收藏夹",
        editPlaylist: "编辑收藏夹",
        deleteDialog: { title: "删除收藏夹", message: "删除后不可恢复，关注本收藏夹的人将无法再访问。确定要删除吗？" },
        filterOptions: { liked: "我关注的收藏夹" },
        guestCanNotCreatePlaylist: "游客不能创建收藏夹",
        canNotCreatePreservedPlaylist: "不能创建系统保留的收藏夹",
        canNotDeletePreservedPlaylist: "不能删除系统保留的收藏夹",
        canNotLikeOwnPlaylist: "不能关注自己的收藏夹",
        playlistNotFound: "收藏夹不存在",
        preservedPlaylistName: { __SYS_PLAYLIST_MARKED: "快速收藏" }
      },
      settings: {
        quickMarkTarget: "默认收藏夹",
        quickMarkTargetCaption: "点击作品卡片右上角按钮后，作品将被添加到这个收藏夹",
        quickMarkTargetPlaylistReset: "默认收藏夹已重置为：{playlistName}"
      },
      favourites: { export: { exportToPlaylist: "导出到收藏夹", selectTargetPlaylist: "目标收藏夹" } },
      workTree: { addToPlayList: "加入播放队列" }
    },
    en: {
      sidebar: { playlists: "Collections", myFavourites: "My Marks" },
      playlist: {
        addToPlaylist: "Add to collection",
        createPlaylist: "Create collection",
        editPlaylist: "Edit collection",
        deleteDialog: { title: "Delete collection", message: "This action cannot be undone. Are you sure you want to delete this collection?" },
        guestCanNotCreatePlaylist: "Guests cannot create collections",
        canNotCreatePreservedPlaylist: "Cannot create system built-in collection",
        canNotDeletePreservedPlaylist: "Cannot delete system built-in collection",
        canNotLikeOwnPlaylist: "Cannot follow your own collection",
        playlistNotFound: "Collection not found",
        preservedPlaylistName: { __SYS_PLAYLIST_MARKED: "Quick saves" }
      },
      settings: {
        quickMarkTarget: "Default collection",
        quickMarkTargetCaption: "If you click the quick-mark button in the top-right corner of a work card, it will be added to this collection.",
        quickMarkTargetPlaylistReset: "The default collection has been reset to: {playlistName}."
      },
      favourites: { export: { exportToPlaylist: "Export to collection", selectTargetPlaylist: "Target collection" } },
      workTree: { addToPlayList: "Add to queue" }
    },
    ja: {
      sidebar: { playlists: "コレクション", myFavourites: "マーク" },
      playlist: { addToPlaylist: "コレクションに追加", preservedPlaylistName: { __SYS_PLAYLIST_MARKED: "クイック保存" } },
      workTree: { addToPlayList: "キューに追加" }
    }
  };
  var SITE_TITLE_RENAMES = [
    { key: "sidebar.playlists", original: "Playlists", pattern: (names) => `^(?:${names}) - `, to: (name) => `${name} - ` },
    { key: "sidebar.myFavourites", original: "Favourites", pattern: (names) => `^(?:${names}) - `, to: (name) => `${name} - ` },
    {
      key: "sidebar.playlists",
      original: "Playlist by",
      pattern: (names) => ` \\| (?:${names}) `,
      to: (name) => ` | ${name} · `,
      renamed: (name) => `${name} ·`
    }
  ];
  var escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  var messageAt = (messages, key) => key.split(".").reduce((o, k) => o && o[k], messages);
  var siteRenameFeature = {
    name: "site-rename",
    init(vm) {
      const i18n = vm.$i18n;
      if (i18n && typeof i18n.mergeLocaleMessage === "function") {
        for (const [locale, messages] of Object.entries(SITE_RENAMES)) i18n.mergeLocaleMessage(locale, messages);
      }
      const rules = SITE_TITLE_RENAMES.map((rule) => {
        const renamed = Object.values(SITE_RENAMES).map((m) => messageAt(m, rule.key)).filter(Boolean).map((name) => rule.renamed ? rule.renamed(name) : name);
        const names = [rule.original, ...renamed].map(escapeRegExp).join("|");
        return { ...rule, regexp: new RegExp(rule.pattern(names)) };
      });
      const fixTitle = () => {
        const doc = pageWindow.document;
        if (typeof vm.$t !== "function") return;
        let title = doc.title;
        for (const rule of rules) title = title.replace(rule.regexp, rule.to(vm.$t(rule.key)));
        if (title !== doc.title) doc.title = title;
      };
      syncNativeIcons();
      new MutationObserver(throttleFrame(syncNativeIcons)).observe(pageWindow.document.body, { childList: true, subtree: true, characterData: true });
      fixTitle();
      new MutationObserver(fixTitle).observe(pageWindow.document.head, { childList: true, subtree: true, characterData: true });
      if (i18n && typeof vm.$watch === "function") vm.$watch(() => i18n.locale, fixTitle);
    }
  };
  /*! 脚本公共样式；各功能特有的样式由各自 mount/init 注入。aop- 前缀避免影响原站组件。 */
  var BASE_CSS = `
      [data-aop-nav]:focus-visible { outline: 2px solid #1976d2; outline-offset: -3px; }
      .body--dark [data-aop-nav]:focus-visible { outline-color: #90caf9; }
      .aop-nav-badge-host { position: relative; }
      .aop-nav-badge { position: absolute; top: -2px; right: -2px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box;
        border-radius: 8px; background: #1976d2; color: #fff; font-size: 10px; line-height: 16px; font-weight: 600; text-align: center;
        pointer-events: none; white-space: nowrap; }
      .aop-nav-badge[data-tone="warn"] { background: #d32f2f; }
      .aop-nav-badge.aop-nav-badge-dot { min-width: 10px; width: 10px; height: 10px; padding: 0; top: 0; right: 0; border-radius: 50%; }
      .aop-page { padding: 24px 32px 120px; max-width: 1400px; margin: 0 auto; color: #222; }
      .body--dark .aop-page { color: #eee; }
      .aop-head { display: flex; align-items: baseline; gap: 12px; margin-bottom: 16px; }
      .aop-head h1 { font-size: 24px; line-height: 32px; margin: 0; font-weight: 500; color: inherit !important; }
      .aop-head .aop-count { color: #888; font-size: 14px; }
      .aop-head .aop-spacer { flex: 1; }
      .aop-date-group { margin: 20px 0 8px; color: #888; font-size: 13px; font-weight: 500; }
      .aop-card { background: #fff; border-radius: 4px; box-shadow: 0 1px 5px rgba(0,0,0,.2); overflow: hidden; }
      .body--dark .aop-card, .body--dark .aop-panel { background: #1d1d1d; color: #eee; }
      .aop-row { display: flex; gap: 16px; padding: 12px 16px; border-bottom: 1px solid rgba(128,128,128,.15); }
      .aop-row:last-child { border-bottom: none; }
      .aop-row:hover { background: rgba(128,128,128,.06); }
      .aop-cover { width: 120px; height: 90px; object-fit: cover; border-radius: 4px; flex: none; cursor: pointer; }
      .aop-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
      .aop-title { font-size: 15px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .aop-title:hover { color: #1976d2; }
      .aop-sub { color: #888; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .aop-progress { display: flex; align-items: center; gap: 10px; color: #888; font-size: 12px; }
      .aop-bar { flex: 0 1 280px; height: 4px; border-radius: 2px; background: rgba(128,128,128,.25); overflow: hidden; }
      .aop-fill { height: 100%; background: #1976d2; transition: width .3s linear; }
      .aop-actions { display: flex; align-items: center; gap: 8px; flex: none; }
      .aop-btn { border: none; border-radius: 4px; padding: 6px 14px; font-size: 13px; cursor: pointer;
        background: #1976d2; color: #fff; }
      .aop-btn.aop-flat { background: none; color: #888; }
      .aop-btn.aop-flat:hover { color: #c10015; }
      .aop-empty { padding: 64px 24px; text-align: center; color: #888; }
      .aop-history-more { display: block; margin: 16px auto 0; min-height: 36px; padding: 6px 20px; }
      .aop-backup { position: relative; }
      .aop-backup > summary { list-style: none; user-select: none; }
      .aop-backup > summary::-webkit-details-marker { display: none; }
      .aop-backup[open] > summary { color: #1976d2; }
      .aop-backup-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 10; width: 240px; padding: 6px;
        display: flex; flex-direction: column; align-items: stretch; background: #fff; border-radius: 6px;
        box-shadow: 0 2px 10px rgba(0,0,0,.2); }
      .body--dark .aop-backup-menu { background: #1d1d1d; }
      .aop-backup-menu .aop-btn { text-align: left; color: inherit; }
      .aop-backup-menu .aop-btn:hover { color: #1976d2; background: rgba(128,128,128,.08); }
      @media (max-width: 700px) {
        .aop-page { padding: 16px 12px 120px; }
        .aop-row { flex-wrap: wrap; }
        .aop-cover { width: 80px; height: 60px; }
        .aop-actions { width: 100%; justify-content: flex-end; }
      }
`;
  /*! ===== 界面改进：统一弹窗、弹出菜单、确认文字、已听完标记等 ===== */
  var dialogVm = null;
  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  }
  /*! 用网站自己的 Quasar 对话框；网站没有提供时退回浏览器自带的弹窗。返回 undefined 表示需要退回。 */
  /*! 和网站 Quasar 菜单同款的弹出菜单：点菜单外、滚动页面、改窗口大小、按 Esc 或 Tab 都会关上；上下键可选择，回车确认。 */
  var aopMenu = {
    current: null,
    isOpenFor(anchor) {
      return !!this.current && this.current.anchor === anchor;
    },
    /*! items: { value, label, checked } 是单选项；{ label, onSelect, danger, divider } 是普通操作，divider 表示上面加分隔线。
     * point: { x, y } 时菜单在这个点弹出（右键、长按），否则贴着 anchor 下方。 */
    open(anchor, { title, items, onPick, point = null }) {
      this.close();
      const doc = pageWindow.document;
      const nodes = [];
      const buttons = items.map((item) => {
        const radio = typeof item.checked === "boolean";
        const button = el("button", {
          type: "button",
          class: `aop-menu-item${item.danger ? " aop-menu-danger" : ""}`,
          role: radio ? "menuitemradio" : "menuitem",
          ...radio ? { "aria-checked": item.checked ? "true" : "false" } : {},
          onclick: () => {
            this.close(true);
            if (item.onSelect) item.onSelect();
            else if (!item.checked) onPick(item.value);
          }
        }, [el("span", { class: "aop-menu-label" }, item.label), item.checked ? markIcon("check") : null]);
        if (item.divider && nodes.length) nodes.push(el("div", { class: "aop-menu-divider", role: "separator" }));
        nodes.push(button);
        return button;
      });
      const menu = el("div", { class: "aop-menu", role: "menu", "aria-label": title || anchor.getAttribute("aria-label") || "" }, [title ? el("div", { class: "aop-menu-title", "aria-hidden": "true" }, title) : null, ...nodes]);
      doc.body.append(menu);
      const rect = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y } : anchor.getBoundingClientRect();
      const vw = pageWindow.innerWidth, vh = pageWindow.innerHeight;
      const width = menu.offsetWidth, height = menu.offsetHeight;
      const left = Math.max(8, Math.min(rect.left, vw - width - 8));
      let top = rect.bottom + (point ? 0 : 4);
      if (top + height > vh - 8 && rect.top - 4 - height >= 8) {
        top = rect.top - 4 - height;
        menu.classList.add("aop-menu-up");
      }
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(Math.max(8, Math.min(top, vh - height - 8)))}px`;
      anchor.setAttribute("aria-expanded", "true");
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          this.close(true);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const index = buttons.indexOf(doc.activeElement);
          const step = event.key === "ArrowDown" ? 1 : -1;
          buttons[(index + step + buttons.length) % buttons.length]?.focus();
        } else if (event.key === "Tab") {
          this.close();
        }
      };
      const onDown = (event) => {
        if (!menu.contains(event.target) && !anchor.contains(event.target)) this.close();
      };
      const onScroll = (event) => {
        if (!menu.contains(event.target)) this.close();
      };
      const onResize = () => this.close();
      doc.addEventListener("keydown", onKey, true);
      doc.addEventListener("pointerdown", onDown, true);
      pageWindow.addEventListener("scroll", onScroll, true);
      pageWindow.addEventListener("resize", onResize);
      this.current = { anchor, menu, cleanup: () => {
        doc.removeEventListener("keydown", onKey, true);
        doc.removeEventListener("pointerdown", onDown, true);
        pageWindow.removeEventListener("scroll", onScroll, true);
        pageWindow.removeEventListener("resize", onResize);
      } };
      (buttons.find((button) => button.getAttribute("aria-checked") === "true") || buttons[0])?.focus({ preventScroll: true });
    },
    close(refocus = false) {
      const current = this.current;
      if (!current) return;
      this.current = null;
      current.cleanup();
      current.menu.remove();
      current.anchor.setAttribute("aria-expanded", "false");
      if (refocus && current.anchor.isConnected) current.anchor.focus({ preventScroll: true });
    }
  };
  function uiDialog(options) {
    const q = dialogVm && dialogVm.$q;
    if (!q || typeof q.dialog !== "function") return Promise.resolve(void 0);
    return new Promise((resolve) => {
      let done = false;
      const finish = (value) => {
        if (!done) {
          done = true;
          resolve(value);
        }
      };
      try {
        const dialog = q.dialog({ class: "aop-dialog", ...options, message: escapeHtml(options.message || "").replace(/\n/g, "<br>"), html: true });
        dialog.onOk((data) => finish({ ok: true, data }));
        if (typeof dialog.onCancel === "function") dialog.onCancel(() => finish({ ok: false }));
        if (typeof dialog.onDismiss === "function") dialog.onDismiss(() => finish({ ok: false }));
      } catch (err) {
        finish(void 0);
      }
    });
  }
  async function uiConfirm(message, { ok = tr("confirmOk"), danger = false, title } = {}) {
    const result = await uiDialog({
      ...title ? { title: escapeHtml(title) } : {},
      message,
      cancel: { label: tr("cancel"), flat: true },
      ok: { label: ok, color: danger ? "negative" : "primary", flat: true },
      ...danger ? { focus: "cancel" } : {}
    });
    if (result === void 0) return pageWindow.confirm(message);
    return result.ok;
  }
  async function uiPrompt(message, value = "") {
    const result = await uiDialog({
      message,
      prompt: { model: value, type: "text" },
      cancel: { label: tr("cancel"), flat: true },
      ok: { label: tr("confirmOk"), flat: true }
    });
    if (result === void 0) return pageWindow.prompt(message, value);
    return result.ok ? String(result.data ?? "") : null;
  }
  /*! 取消关注不弹提示：星标本身的变化就是反馈。 */
  function unfollowItem(vm, type, target) {
    const data = favoritesStore.all();
    const index = data[type].findIndex((item) => sameFavorite(item, target));
    if (index < 0) return false;
    favoritesStore.remove(type, data[type][index].id);
    return true;
  }
  Object.assign(MESSAGES["zh-CN"], {
    confirmOk: "确定",
    clearAllLocalOnly: "只清空这台设备，并停止这台设备的同步",
    clearAllOk: "清空",
    trackFinished: "已听完",
    addNotFound: (names) => `网站上没有找到：${names}\n\n仍然添加的话，作品数量会显示“未知”，也可能是名字写错了。`,
    addAnyway: "仍然添加",
    addSkip: "不添加"
  });
  Object.assign(MESSAGES.en, {
    confirmOk: "OK",
    clearAllLocalOnly: "Clear only this device and stop syncing it",
    clearAllOk: "Clear",
    trackFinished: "Finished",
    addNotFound: (names) => `Not found on the site: ${names}\n\nIf you add them anyway, their work count will show as unknown. The name may be misspelled.`,
    addAnyway: "Add anyway",
    addSkip: "Don't add"
  });
  Object.assign(MESSAGES.ja, {
    confirmOk: "OK",
    clearAllLocalOnly: "この端末だけ消去し、この端末の同期を停止する",
    clearAllOk: "消去",
    trackFinished: "再生済み",
    addNotFound: (names) => `サイトに見つかりません：${names}\n\nこのまま追加すると作品数は不明と表示されます。名前の誤りかもしれません。`,
    addAnyway: "このまま追加",
    addSkip: "追加しない"
  });
  GM_addStyle(`
      .aop-chip .aop-chip-move { opacity: .55; }
      .aop-chip:hover .aop-chip-move, .aop-chip:focus-within .aop-chip-move { opacity: 1; }
      .aop-track-hint.aop-track-done .aop-track-hint-text { color: #2e7d32; font-weight: 500; }
      .body--dark .aop-track-hint.aop-track-done .aop-track-hint-text { color: #81c784; }
      .q-item.bg-teal .aop-track-hint.aop-track-done .aop-track-hint-text { color: #fff; }
      .body--dark .aop-tab { color: #aaa; }
      .body--dark .aop-tab.aop-on { color: #90caf9; border-bottom-color: #90caf9; }
      .body--dark .aop-chip-name:hover, .body--dark .aop-group-tools button:hover, .body--dark .aop-add-group:hover,
      .body--dark .aop-refresh:hover, .body--dark .aop-backup-menu .aop-btn:hover { color: #90caf9; }
      .body--dark .aop-count-error { color: #ff8a80; }
      .body--dark .aop-btn.aop-flat:hover { color: #ff8a80; }
      .body--dark .aop-title:hover { color: #90caf9; }
`);
  /*! 脚本自检：同步一直失败、某个功能没加载起来、网站改版导致脚本找不到要挂接的地方时，
   * 在侧栏“数据管理”上标一个红点，并在数据管理页最上面列出来。平时什么都不显示。 */
  Object.assign(MESSAGES["zh-CN"], {
    healthTitle: "需要处理",
    healthCount: (n) => `${n} 个问题`,
    healthSync: (text) => `同步一直没成功：${text}`,
    healthFeature: (names) => `这些功能没能加载：${names}。可以刷新页面再试；一直这样多半是网站改版了，请把脚本更新到最新版。`,
    healthPlayer: "网站的播放器和脚本对不上，播放进度和历史可能不会记录。请把脚本更新到最新版。",
    healthPages: "网站不支持脚本添加页面，“历史记录”“我的关注”“数据管理”页打不开。请把脚本更新到最新版。",
    healthSolo: "作品列表页和脚本对不上，“只看单人出演”按钮不会出现。",
    healthTrackHints: "作品页的音轨列表和脚本对不上，音轨上不会显示听到哪里。",
    healthStartupToast: (names) => `asmr.one plus：${names} 没能加载，详情见“数据管理”`,
    featureNames: {
      progress: "播放进度", history: "播放历史", "subtitle-marks": "字幕标记", favorites: "我的关注",
      "solo works": "只看单人出演", "playlist-remove-guard": "移出收藏确认", "player-hints": "播放器按钮提示",
      "data-management": "数据管理", "mobile-layout": "手机布局", "gist-sync": "同步", "site-rename": "网站文字修正"
    }
  });
  Object.assign(MESSAGES.en, {
    healthTitle: "Needs attention",
    healthCount: (n) => plural(n, "problem", "problems"),
    healthSync: (text) => `Sync keeps failing: ${text}`,
    healthFeature: (names) => `These features didn't load: ${names}. Try reloading the page. If it keeps happening, the site has probably changed; please update the script.`,
    healthPlayer: "The site's player no longer matches the script, so progress and history may not be saved. Please update the script.",
    healthPages: "The site doesn't let the script add pages, so History, Following and Script data won't open. Please update the script.",
    healthSolo: "The works list no longer matches the script, so the solo works button won't appear.",
    healthTrackHints: "The track list on work pages no longer matches the script, so track progress won't show.",
    healthStartupToast: (names) => `asmr.one plus: ${names} didn't load. See Script data for details.`,
    featureNames: {
      progress: "Playback progress", history: "History", "subtitle-marks": "Subtitle marks", favorites: "Following",
      "solo works": "Solo works filter", "playlist-remove-guard": "Remove confirmation", "player-hints": "Player button hints",
      "data-management": "Script data", "mobile-layout": "Mobile layout", "gist-sync": "Sync", "site-rename": "Site text fixes"
    }
  });
  Object.assign(MESSAGES.ja, {
    healthTitle: "対応が必要",
    healthCount: (n) => `${n} 件の問題`,
    healthSync: (text) => `同期が失敗し続けています：${text}`,
    healthFeature: (names) => `次の機能を読み込めませんでした：${names}。ページを再読み込みしてください。続く場合はサイトが変わった可能性が高いので、スクリプトを最新版に更新してください。`,
    healthPlayer: "サイトのプレーヤーがスクリプトと合わず、再生位置と履歴が記録されない可能性があります。スクリプトを最新版に更新してください。",
    healthPages: "サイトがスクリプトのページ追加に対応しておらず、履歴・フォロー・データ管理のページが開けません。スクリプトを最新版に更新してください。",
    healthSolo: "作品一覧がスクリプトと合わず、ソロ出演ボタンが表示されません。",
    healthTrackHints: "作品ページのトラック一覧がスクリプトと合わず、トラックの再生位置が表示されません。",
    healthStartupToast: (names) => `asmr.one plus：${names} を読み込めませんでした。詳細は「データ管理」へ`,
    featureNames: {
      progress: "再生位置", history: "再生履歴", "subtitle-marks": "字幕マーク", favorites: "フォロー",
      "solo works": "ソロ出演のみ", "playlist-remove-guard": "削除の確認", "player-hints": "プレーヤーのヒント",
      "data-management": "データ管理", "mobile-layout": "モバイル表示", "gist-sync": "同期", "site-rename": "サイト表記の修正"
    }
  });
  var HEALTH_CONFIRM_MS = 5e3;
  var HEALTH_SYNC_STALE_MS = 60 * 60 * 1e3;
  var HEALTH_SYNC_FATAL = new Set(["token", "notFound", "data"]);
  var PLAYER_MUTATIONS = ["AudioPlayer/SET_QUEUE", "AudioPlayer/SET_TRACK", "AudioPlayer/SET_CURRENT_TIME", "AudioPlayer/SET_DURATION", "AudioPlayer/ON_PLAY", "AudioPlayer/ON_PAUSE"];
  var healthMonitor = {
    problems: new Map(),
    suspects: new Map(),
    failedFeatures: [],
    listeners: new Set(),
    syncFailures: 0,
    report(id, text) {
      const previous = this.problems.get(id);
      this.problems.set(id, text);
      if (previous !== text) this.changed();
    },
    clear(id) {
      this.suspects.delete(id);
      if (this.problems.delete(id)) this.changed();
    },
    /*! 页面结构类的检查：网页还在渲染时可能短暂对不上，隔 5 秒以上再次对不上才算问题。 */
    check(id, ok, text, now = Date.now()) {
      if (ok) return this.clear(id);
      if (this.problems.has(id)) return;
      const since = this.suspects.get(id);
      if (since == null) this.suspects.set(id, now);
      else if (now - since >= HEALTH_CONFIRM_MS) this.report(id, text);
    },
    list() {
      return [...this.problems.entries()].map(([id, text]) => ({ id, text: typeof text === "function" ? text() : text }));
    },
    changed() {
      if (typeof refreshNavBadges === "function") refreshNavBadges();
      for (const fn of this.listeners) {
        try {
          fn();
        } catch (err) {
          console.error(LOG_PREFIX, "自检", err);
        }
      }
    },
    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    },
    featureNames(names) {
      const labels = tr("featureNames") || {};
      return names.map((name) => labels[name] || name).join("、");
    },
    featureFailed(name) {
      if (!this.failedFeatures.includes(name)) this.failedFeatures.push(name);
      this.report("features", () => tr("healthFeature", this.featureNames(this.failedFeatures)));
    },
    /*! 同步：令牌失效、Gist 不存在、数据格式不对这几种不会自己好，马上提示；
     * 网络之类的偶发失败，连续 3 次，或连续 2 次且已超过 1 小时没同步成功，才提示。成功一次就清掉。 */
    onSync(status, lastSyncAt = 0, now = Date.now()) {
      if (!status || status.state === "running") return;
      if (status.state !== "error") {
        this.syncFailures = 0;
        return this.clear("sync");
      }
      this.syncFailures++;
      const kind = status.error && status.error.syncKind || "other";
      const stale = !lastSyncAt || now - lastSyncAt > HEALTH_SYNC_STALE_MS;
      if (HEALTH_SYNC_FATAL.has(kind) || this.syncFailures >= 3 || this.syncFailures >= 2 && stale) {
        const error = status.error;
        this.report("sync", () => tr("healthSync", syncErrorText(error)));
      }
    },
    /*! 启动后检查网站的播放器和路由是不是脚本认识的样子。 */
    checkSite(vm) {
      const mutations = vm.$store && vm.$store._mutations;
      if (mutations && typeof mutations === "object") {
        const missing = PLAYER_MUTATIONS.filter((name) => !mutations[name]);
        if (missing.length) {
          console.warn(LOG_PREFIX, "网站播放器缺少", missing);
          this.report("player", () => tr("healthPlayer"));
        } else this.clear("player");
      }
      const router = vm.$router;
      if (!router || typeof router.addRoute !== "function" || typeof router.getRoutes !== "function") this.report("pages", () => tr("healthPages"));
      else this.clear("pages");
    },
    badge() {
      const count = this.problems.size;
      return count ? { text: "", tone: "warn", title: tr("healthCount", count) } : null;
    },
    /*! 数据管理页最上面的提示卡片；没有问题时返回 null。 */
    card() {
      const items = this.list();
      if (!items.length) return null;
      return el("section", { class: "aop-card aop-health", role: "alert", "data-aop-health": "" }, [
        el("h2", { class: "aop-health-title" }, tr("healthTitle")),
        el("ul", { class: "aop-health-list" }, items.map(({ id, text }) => el("li", { "data-health": id }, text)))
      ]);
    },
    init(vm) {
      GM_addStyle(`
      .aop-health { margin: 0 0 16px; padding: 16px 20px; border-left: 4px solid #d32f2f; }
      .aop-health-title { margin: 0 0 8px; font-size: 16px; line-height: 24px; font-weight: 500; color: #c10015; }
      .body--dark .aop-health-title { color: #ff8a80; }
      .aop-health-list { margin: 0; padding-left: 20px; font-size: 14px; line-height: 1.6; }
    `);
      this.checkSite(vm);
      if (this.failedFeatures.length) notify(vm, tr("healthStartupToast", this.featureNames(this.failedFeatures)));
    }
  };
  /*! ===== GitHub Gist 多设备自动同步 =====
   * 同步内容与“导出全部数据”相同：关注与分组、播放历史、播放进度和字幕标记。令牌只保存在本机脚本管理器存储里，
   * 不进入备份文件，也不会放进网页能读到的地方；请求通过 GM_xmlhttpRequest 直接发往 api.github.com。
   * 合并采用三方合并：以上次同步结果为基准，识别两端各自的新增、修改和删除；历史和进度按更新时间取较新的一条。 */
  var SYNC_SETTINGS_KEY = "sync-settings";
  var SYNC_BASE_KEY = "sync-base";
  var SYNC_FILE = "asmr-one-plus-sync.json";
  var SYNC_DATA_KEYS = new Set(["history", "progress", "favorites"]);
  var SYNC_DEBOUNCE_MS = 5e3;
  var SYNC_PAUSE_DELAY_MS = 2e3;
  var SYNC_RETRY_MS = 120e3;
  var SYNC_FOCUS_THROTTLE_MS = 5e3;
  Object.assign(MESSAGES["zh-CN"], {
    syncTitle: "多设备同步（GitHub Gist）",
    syncGuideTitle: "设置方法",
    syncGuideLink: "GitHub 新建令牌页面",
    syncGuideSteps: [
      "准备一个 GitHub 账号：没有的话先到 github.com 免费注册，并保持登录。",
      ["打开", "（新标签页）。gist 权限已经勾好，其他选项都不用勾。"],
      "Note 随便写；Expiration（有效期）选 No expiration 最省事。选了期限的话，到期后要回来换新令牌。",
      "拉到页面最底部点 Generate token，复制生成的令牌（ghp_ 开头，只显示这一次）。",
      "把令牌粘贴到上面的输入框，点「保存并同步」，看到「已同步」就成功了。",
      "手机或别的电脑：装好同一个脚本，打开这个数据管理页，粘贴同一个令牌，点「保存并同步」，就会接上同一份数据。"
    ],
    syncGuideNote: "数据存在你自己 GitHub 账号里的私有 Gist（别人看不到）。不想用了就点「停止同步」，再到 GitHub 的令牌页面删掉这个令牌。",
    syncHint: "在多台设备之间同步关注、历史、播放进度和字幕标记。",
    syncTokenLabel: "GitHub 令牌",
    syncTokenPlaceholder: "ghp_… 或 github_pat_…",
    syncTokenSaved: (tail) => `已保存 ····${tail}`,
    syncTokenHelp: "还没有令牌？",
    syncTokenCreate: "在 GitHub 上创建（已预选 gist 权限）",
    syncTokenSteps: "，有效期按需选择，拉到页面底部点 Generate token，把生成的令牌复制粘贴到上面。",
    syncAdvanced: "高级设置",
    syncGistLabel: "Gist ID（可留空）",
    syncGistPlaceholder: "留空自动查找",
    syncSave: "保存并同步",
    syncNow: "立即同步",
    syncStop: "停止同步",
    syncStopConfirm: "停止同步，并从本机删除令牌？Gist 里的数据不会删除，本机数据也会保留。",
    syncNeedToken: "请先填写 GitHub 令牌",
    syncBadToken: "令牌格式不对（不能有空格），请重新复制一次",
    syncBadGist: "Gist ID 格式不对，可以留空让脚本自动查找或新建",
    syncOff: "未开启同步",
    syncRunning: "同步中…",
    syncVerifying: "验证中…",
    syncVerifyFail: (reason, kept) => kept ? `没有保存：${reason}。原来的令牌和 Gist ID 没变。` : `没有保存：${reason}。`,
    syncWhyToken: "令牌无效或已过期",
    syncWhyScope: "这个令牌没有 gist 权限，新建令牌时要勾选 gist",
    syncWhyGist: "找不到这个 Gist，请检查 Gist ID，或留空让脚本自动查找",
    syncWhyNotOwn: "这个 Gist 不属于这个令牌的账号",
    syncWhyForbidden: "GitHub 暂时拒绝了请求，请稍后再试",
    syncWhyNetwork: "连不上 GitHub，请检查网络后再试",
    syncWhyOther: (status) => `GitHub 返回了错误（${status}）`,
    syncOk: (time) => `已同步（${time}）`,
    syncLastOk: (time) => `上次成功同步：${time}`,
    syncDone: "同步完成",
    syncErrNetwork: "连不上 GitHub（网络问题）。数据已保存在本机，网络恢复后会自动再同步。",
    syncErrToken: "GitHub 令牌无效或已过期，请在“数据管理”里重新填写。",
    syncErrForbidden: "GitHub 拒绝了请求：令牌可能没有 gist 权限，或请求太频繁，稍后会自动重试。",
    syncErrNotFound: "找不到同步用的 Gist。请检查 Gist ID，或把它清空后保存，让脚本重新查找或新建。",
    syncErrData: "Gist 里的同步数据格式不正确，本次没有改动本机数据。",
    syncErrOther: (status) => `同步失败（${status}），稍后会自动重试。`,
    syncOldDevice: (version) => `另一台设备还在用旧版 asmr.one plus（${version}），它同步时会删掉“已听完”标记。这台设备会把标记补回去，但请把那台也更新到 ${SCRIPT_VERSION}。`
  });
  Object.assign(MESSAGES.en, {
    syncTitle: "Sync across devices (GitHub Gist)",
    syncGuideTitle: "How to set up",
    syncGuideLink: "GitHub's new token page",
    syncGuideSteps: [
      "Have a GitHub account: sign up for free at github.com if needed, and stay signed in.",
      ["Open ", " (new tab). The gist scope is already ticked; leave everything else unticked."],
      "Note can be anything. For Expiration, No expiration is easiest; otherwise you'll need a new token when it expires.",
      "Scroll to the bottom, click Generate token, and copy the token (starts with ghp_, shown only once).",
      "Paste it into the box above and click Save and sync. When it says Synced, you're done.",
      "On your phone or another computer: install the same script, open this Data page, paste the same token and click Save and sync."
    ],
    syncGuideNote: "Your data is kept in a private Gist in your own GitHub account. To stop, click Stop syncing, then delete the token on GitHub's token page.",
    syncHint: "Sync follows, history, progress and subtitle marks across your devices.",
    syncTokenLabel: "GitHub token",
    syncTokenPlaceholder: "ghp_… or github_pat_…",
    syncTokenSaved: (tail) => `Saved ····${tail}`,
    syncTokenHelp: "No token yet?",
    syncTokenCreate: "Create one on GitHub (gist scope preselected)",
    syncTokenSteps: ". Pick an expiration, click Generate token at the bottom, then copy the token and paste it above.",
    syncAdvanced: "Advanced",
    syncGistLabel: "Gist ID (optional)",
    syncGistPlaceholder: "Leave empty to find it automatically",
    syncSave: "Save and sync",
    syncNow: "Sync now",
    syncStop: "Stop syncing",
    syncStopConfirm: "Stop syncing and remove the token from this device? The gist and the data on this device are kept.",
    syncNeedToken: "Enter a GitHub token first",
    syncBadToken: "That token doesn't look right: it can't contain spaces. Copy it again",
    syncBadGist: "That Gist ID doesn't look right. Leave it empty to find or create one.",
    syncOff: "Sync is off",
    syncRunning: "Syncing…",
    syncVerifying: "Checking…",
    syncVerifyFail: (reason, kept) => kept ? `Not saved: ${reason}. Your previous token and Gist ID are unchanged.` : `Not saved: ${reason}.`,
    syncWhyToken: "the token is invalid or expired",
    syncWhyScope: "this token doesn't have the gist scope; tick gist when you create it",
    syncWhyGist: "that gist wasn't found; check the Gist ID, or leave it empty to find one automatically",
    syncWhyNotOwn: "that gist belongs to a different account than this token",
    syncWhyForbidden: "GitHub refused the request for now; try again later",
    syncWhyNetwork: "can't reach GitHub; check your connection and try again",
    syncWhyOther: (status) => `GitHub returned an error (${status})`,
    syncOk: (time) => `Synced (${time})`,
    syncLastOk: (time) => `Last synced: ${time}`,
    syncDone: "Sync complete",
    syncErrNetwork: "Can't reach GitHub. Your data is kept on this device and will sync when the connection is back.",
    syncErrToken: "The GitHub token is invalid or expired. Enter it again under Data management.",
    syncErrForbidden: "GitHub refused the request. The token may lack the gist scope, or there were too many requests; it will retry later.",
    syncErrNotFound: "The sync gist wasn't found. Check the Gist ID, or clear it and save to find or create one.",
    syncErrData: "The sync data in the gist is invalid, so nothing on this device was changed.",
    syncErrOther: (status) => `Sync failed (${status}). It will retry later.`,
    syncOldDevice: (version) => `Another device still runs an old asmr.one plus (${version}), which removes "finished" marks when it syncs. This device puts them back, but please update that one to ${SCRIPT_VERSION} too.`
  });
  Object.assign(MESSAGES.ja, {
    syncTitle: "端末間の同期（GitHub Gist）",
    syncGuideTitle: "設定方法",
    syncGuideLink: "GitHub のトークン作成ページ",
    syncGuideSteps: [
      "GitHub アカウントを用意します。なければ github.com で無料登録し、ログインしたままにします。",
      ["", "を開きます（新しいタブ）。gist は選択済みなので、ほかは選ばなくて大丈夫です。"],
      "Note は自由に入力。Expiration（有効期限）は No expiration が手軽です。期限を付けた場合は切れたら作り直します。",
      "ページ下部の Generate token を押し、表示されたトークン（ghp_ で始まる、一度だけ表示）をコピーします。",
      "上の欄に貼り付けて「保存して同期」を押します。「同期済み」と出れば完了です。",
      "スマホや別の PC：同じスクリプトを入れてこのデータ管理ページを開き、同じトークンを貼って「保存して同期」を押します。"
    ],
    syncGuideNote: "データはあなたの GitHub アカウント内の非公開 Gist に保存されます。やめるときは「同期を停止」を押し、GitHub のトークンページでトークンを削除してください。",
    syncHint: "フォロー、履歴、再開位置、字幕マークを端末間で同期します。",
    syncTokenLabel: "GitHub トークン",
    syncTokenPlaceholder: "ghp_… または github_pat_…",
    syncTokenSaved: (tail) => `保存済み ····${tail}`,
    syncTokenHelp: "トークンがまだない場合は",
    syncTokenCreate: "GitHub で作成（gist 権限を選択済み）",
    syncTokenSteps: "。有効期限を選び、ページ下部の Generate token を押して、表示されたトークンを上に貼り付けてください。",
    syncAdvanced: "詳細設定",
    syncGistLabel: "Gist ID（空欄可）",
    syncGistPlaceholder: "空欄で自動検索",
    syncSave: "保存して同期",
    syncNow: "今すぐ同期",
    syncStop: "同期を停止",
    syncStopConfirm: "同期を停止し、この端末からトークンを削除しますか？Gist とこの端末のデータは残ります。",
    syncNeedToken: "先に GitHub トークンを入力してください",
    syncBadToken: "トークンの形式が正しくありません（空白は入れられません）。もう一度コピーしてください",
    syncBadGist: "Gist ID の形式が正しくありません。空欄にすると自動で探すか作成します",
    syncOff: "同期はオフです",
    syncRunning: "同期中…",
    syncVerifying: "確認中…",
    syncVerifyFail: (reason, kept) => kept ? `保存していません：${reason}。元のトークンと Gist ID はそのままです。` : `保存していません：${reason}。`,
    syncWhyToken: "トークンが無効か期限切れです",
    syncWhyScope: "このトークンには gist 権限がありません。作成時に gist にチェックを入れてください",
    syncWhyGist: "この Gist が見つかりません。Gist ID を確認するか、空欄にして自動で探してください",
    syncWhyNotOwn: "この Gist はトークンのアカウントのものではありません",
    syncWhyForbidden: "GitHub が一時的にリクエストを拒否しました。後でもう一度お試しください",
    syncWhyNetwork: "GitHub に接続できません。ネットワークを確認してもう一度お試しください",
    syncWhyOther: (status) => `GitHub がエラーを返しました（${status}）`,
    syncOk: (time) => `同期済み（${time}）`,
    syncLastOk: (time) => `最後の同期：${time}`,
    syncDone: "同期しました",
    syncErrNetwork: "GitHub に接続できません。データはこの端末に保存されており、接続が戻ると自動で同期します。",
    syncErrToken: "GitHub トークンが無効か期限切れです。「データ管理」で入力し直してください。",
    syncErrForbidden: "GitHub がリクエストを拒否しました。トークンに gist 権限がないか、リクエストが多すぎます。後で自動で再試行します。",
    syncErrNotFound: "同期用の Gist が見つかりません。Gist ID を確認するか、空欄にして保存してください。",
    syncErrData: "Gist の同期データの形式が正しくないため、この端末のデータは変更していません。",
    syncErrOther: (status) => `同期に失敗しました（${status}）。後で自動で再試行します。`,
    syncOldDevice: (version) => `別の端末で古い asmr.one plus（${version}）が使われています。同期のたびに「聴き終わり」の印が消えます。この端末で印を戻しますが、その端末も ${SCRIPT_VERSION} に更新してください。`
  });
  function syncError(kind, status) {
    const error = new Error(kind);
    error.syncKind = kind;
    error.status = status;
    return error;
  }
  function syncErrorText(error) {
    switch (error && error.syncKind) {
      case "network": return tr("syncErrNetwork");
      case "token": return tr("syncErrToken");
      case "forbidden": return tr("syncErrForbidden");
      case "notFound": return tr("syncErrNotFound");
      case "data": return tr("syncErrData");
      default: return tr("syncErrOther", error && error.status || error && error.message || "?");
    }
  }
  /*! 令牌只随请求发往 api.github.com；原始文件地址只接受 gist.githubusercontent.com，且不带令牌。 */
  function gistRequest(method, url, { token = null, body = null, json = true, withScopes = false } = {}) {
    const target = new URL(url);
    const api = target.origin === "https://api.github.com";
    const raw = target.origin === "https://gist.githubusercontent.com";
    if (!api && !raw) return Promise.reject(syncError("other", "url"));
    return new Promise((resolve, reject) => {
      const headers = { Accept: api ? "application/vnd.github+json" : "text/plain" };
      if (api) headers["X-GitHub-Api-Version"] = "2022-11-28";
      if (api && token) headers.Authorization = `Bearer ${token}`;
      if (body != null) headers["Content-Type"] = "application/json";
      GM_xmlhttpRequest({
        method,
        url: target.href,
        headers,
        data: body != null ? JSON.stringify(body) : void 0,
        timeout: 2e4,
        anonymous: true,
        nocache: true,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) {
            if (!json) return resolve(res.responseText);
            try {
              const data = res.responseText ? JSON.parse(res.responseText) : null;
              if (!withScopes) return resolve(data);
              /*! 经典令牌的响应头里有 X-OAuth-Scopes；细粒度令牌没有这个头，记为 null。 */
              const match = /^x-oauth-scopes:[ \t]*(.*)$/im.exec(res.responseHeaders || "");
              resolve({ data, scopes: match ? match[1].split(",").map((x) => x.trim()).filter(Boolean) : null });
            } catch {
              reject(syncError("data"));
            }
          } else if (res.status === 401) reject(syncError("token", 401));
          else if (res.status === 403 || res.status === 429) reject(syncError("forbidden", res.status));
          else if (res.status === 404) reject(syncError("notFound", 404));
          else if (!res.status) reject(syncError("network"));
          else reject(syncError("other", res.status));
        },
        onerror: () => reject(syncError("network")),
        ontimeout: () => reject(syncError("network")),
        onabort: () => reject(syncError("network"))
      });
    });
  }
  function parseGistId(text) {
    const value = String(text || "").trim().replace(/[?#].*$/, "").replace(/\/+$/, "");
    if (!value) return "";
    const id = value.split("/").pop();
    return /^[0-9a-f]{20,40}$/i.test(id) ? id.toLowerCase() : null;
  }
  /*! 对象键排序后再序列化，用来比较两份数据是否相同，避免键顺序不同造成无意义的上传。 */
  function stableJson(value) {
    return JSON.stringify(value, (key, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((k) => [k, item[k]])) : item);
  }
  var syncCore = (data) => ({ history: data.history, progress: data.progress, favorites: data.favorites });
  var syncClone = (value) => JSON.parse(JSON.stringify(value));
  /*! Gist 接口返回的版本历史最新的在前；取最新一版的版本号，没有时返回 null。 */
  function gistRevision(gist, index = 0) {
    const entry = gist && Array.isArray(gist.history) ? gist.history[index] : null;
    return entry && typeof entry.version === "string" && /^[0-9a-f]{40}$/i.test(entry.version) ? entry.version : null;
  }
  /*! 带更新时间的记录（历史、进度）：两端都有取较新；只有一端有时，若基准里有且这一端自基准后没有更新，
   * 说明另一端删除了它，跟随删除；否则保留。 */
  function mergeStamped(base, local, remote) {
    const result = {};
    for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const mine = local[key], theirs = remote[key], before = base[key];
      if (mine && theirs) result[key] = (theirs.updatedAt || 0) > (mine.updatedAt || 0) ? theirs : mine;
      else if (mine) {
        if (before && (mine.updatedAt || 0) <= (before.updatedAt || 0)) continue;
        result[key] = mine;
      } else {
        if (before && (theirs.updatedAt || 0) <= (before.updatedAt || 0)) continue;
        result[key] = theirs;
      }
    }
    return result;
  }
  /*! 排列顺序：一端自基准后调整过顺序就用这一端的顺序，否则用另一端的；另一端新增的项按它在原列表里的相对位置插入。 */
  function mergeOrder(base, local, remote, keep) {
    const baseSet = new Set(base), localSet = new Set(local);
    const changed = JSON.stringify(local.filter((k) => baseSet.has(k))) !== JSON.stringify(base.filter((k) => localSet.has(k)));
    const [primary, secondary] = changed ? [local, remote] : [remote, local];
    const result = primary.filter((k) => keep.has(k));
    for (let i = 0; i < secondary.length; i++) {
      const k = secondary[i];
      if (!keep.has(k) || result.includes(k)) continue;
      const next = secondary.slice(i + 1).find((other) => result.includes(other));
      if (next === void 0) result.push(k);
      else result.splice(result.indexOf(next), 0, k);
    }
    return result;
  }
  function mergeGroups(type, base, local, remote) {
    const inbox = FAVORITE_TYPES[type].inbox;
    const keep = new Set([...local.filter((group) => remote.includes(group) || !base.includes(group)), ...remote.filter((group) => local.includes(group) || !base.includes(group)), inbox]);
    const groups = mergeOrder(base, local, remote, keep);
    if (!groups.includes(inbox)) groups.push(inbox);
    return groups;
  }
  function mergeFollows(type, groups, base, local, remote) {
    const key = (item) => String(item.id);
    const baseMap = new Map(base.map((item) => [key(item), item]));
    const localMap = new Map(local.map((item) => [key(item), item]));
    const remoteMap = new Map(remote.map((item) => [key(item), item]));
    const merged = new Map();
    for (const [id, mine] of localMap) {
      const theirs = remoteMap.get(id), before = baseMap.get(id);
      if (!theirs) {
        if (!before) merged.set(id, { ...mine });
        continue;
      }
      const item = { ...mine, group: before && mine.group === before.group ? theirs.group : mine.group };
      const siteId = mine.siteId != null ? mine.siteId : theirs.siteId;
      if (siteId != null) item.siteId = siteId;
      const aliases = [...new Set([...mine.aliases || [], ...theirs.aliases || []])];
      if (aliases.length) item.aliases = aliases;
      takeNewerSeen(item, theirs);
      merged.set(id, item);
    }
    for (const [id, theirs] of remoteMap) if (!localMap.has(id) && !baseMap.has(id)) merged.set(id, { ...theirs });
    const inbox = FAVORITE_TYPES[type].inbox;
    const result = mergeOrder([...baseMap.keys()], [...localMap.keys()], [...remoteMap.keys()], new Set(merged.keys())).map((id) => merged.get(id));
    for (const item of result) if (!groups.includes(item.group)) item.group = inbox;
    return result.filter((item, index) => result.findIndex((other) => sameFavorite(other, item)) === index);
  }
  /*! 版本号逐段按数字比较；缺少或无法识别时当作旧版本。 */
  function versionBefore(version, than) {
    if (typeof version !== "string" || !/^\d+(\.\d+)*$/.test(version)) return true;
    const a = version.split(".").map(Number), b = than.split(".").map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0);
    return false;
  }
  /*! 1.3.1 以前的版本合并时，会把历史里已听完的那条音轨的进度删掉（它们不认“已听完”标记）。
   * 远端是这些旧版本写的时，这样被删掉的听完标记不跟随删除，保留本机的。 */
  var SYNC_MARKER_VERSION = "1.3.1";
  function keepFinishedMarkers(progress, history, local, remote) {
    const finished = new Set(history.filter((entry) => isFinished(entry.t, entry.d)).map((entry) => entry.trackHash));
    for (const [key, mine] of Object.entries(local)) {
      if (key in remote || progress[key] || !finished.has(key) || !isFinished(mine.t, mine.d)) continue;
      progress[key] = mine;
    }
    return progress;
  }
  /*! 1.3.4 以前的版本历史最多 200 部、进度最多 2000 条，它们合并时会把超出的截掉再上传。
   * 远端是这些旧版本写的时，被截掉的记录不能当成“对方删除了”而跟着删：
   * 远端历史接近 200 部（截断后旧设备上可能又删了几部，所以按 180 部算）时，比它最旧一条还旧的作品当作被截掉；
   * 进度接近 2000 条时，不在远端历史里、又比远端这类记录里最旧的还旧的当作被截掉。这些记录把远端那份补回来再合并。
   * 比这条界线新的记录不见了，仍是对方真的删了，照常跟着删。旧设备清空历史或进度后条数很少，不会被当成截断。 */
  var SYNC_LIMIT_VERSION = "1.3.4";
  var OLD_HISTORY_LIMIT = 200;
  var OLD_PROGRESS_LIMIT = 2e3;
  var OLD_LIMIT_SLACK = 0.9;
  function restoreTruncated(base, local, remote) {
    const history = remote.history;
    let restoredHistory = history;
    if (history.length >= OLD_HISTORY_LIMIT * OLD_LIMIT_SLACK) {
      const oldest = Math.min(...history.map((entry) => entry.updatedAt || 0));
      const present = new Set(history.map((entry) => entry.workId));
      const cut = local.history.filter((entry) => !present.has(entry.workId) && (entry.updatedAt || 0) <= oldest);
      if (cut.length) restoredHistory = [...history, ...cut];
    }
    const progress = remote.progress;
    let restoredProgress = progress;
    const keys = Object.keys(progress);
    if (keys.length >= OLD_PROGRESS_LIMIT * OLD_LIMIT_SLACK) {
      const kept = new Set(history.map((entry) => String(entry.workId)));
      const others = keys.filter((key) => !kept.has(key.split("/")[0])).map((key) => progress[key].updatedAt || 0);
      const oldest = others.length ? Math.min(...others) : Infinity;
      for (const [key, mine] of Object.entries(local.progress)) {
        if (key in progress || kept.has(key.split("/")[0]) || (mine.updatedAt || 0) > oldest) continue;
        if (restoredProgress === progress) restoredProgress = { ...progress };
        restoredProgress[key] = mine;
      }
    }
    return restoredHistory === history && restoredProgress === progress ? remote : { ...remote, history: restoredHistory, progress: restoredProgress };
  }
  function mergeSyncData(base, local, remote, { remoteVersion = SCRIPT_VERSION } = {}) {
    if (base && versionBefore(remoteVersion, SYNC_LIMIT_VERSION)) remote = restoreTruncated(base, local, remote);
    if (!base) {
      const merged = backupFeature.merge(syncClone(remote), syncClone(local));
      return { ...merged, favoritesTab: local.favoritesTab };
    }
    const byWork = (list) => Object.fromEntries(list.map((entry) => [String(entry.workId), entry]));
    const history = Object.values(mergeStamped(byWork(base.history), byWork(local.history), byWork(remote.history))).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, HISTORY_LIMIT);
    let progress = mergeStamped(base.progress, local.progress, remote.progress);
    if (versionBefore(remoteVersion, SYNC_MARKER_VERSION)) progress = keepFinishedMarkers(progress, history, local.progress, remote.progress);
    progress = pruneProgress(markFinishedProgress(history, progress), history);
    const favorites = { groups: {} };
    for (const type of Object.keys(FAVORITE_TYPES)) {
      const groups = mergeGroups(type, base.favorites.groups[type] || [], local.favorites.groups[type], remote.favorites.groups[type]);
      favorites.groups[type] = groups;
      favorites[type] = mergeFollows(type, groups, base.favorites[type] || [], local.favorites[type], remote.favorites[type]);
    }
    return { history, progress, favorites, favoritesTab: local.favoritesTab };
  }
  var syncFeature = {
    name: "gist-sync",
    vm: null,
    applying: false,
    dirty: false,
    changeCount: 0,
    timer: null,
    retryTimer: null,
    running: null,
    again: false,
    lastStart: 0,
    lastDone: 0,
    status: { state: "off" },
    notifiedErrors: new Set(),
    oldDeviceNotified: new Set(),
    statusEls: new Set(),
    say(message) {
      const vm = this.vm || dataManagementFeature.vm;
      if (vm) notify(vm, message);
      else log(message);
    },
    settings() {
      const value = storage.get(SYNC_SETTINGS_KEY, {});
      return value && typeof value === "object" ? value : {};
    },
    saveSettings(next) {
      storage.set(SYNC_SETTINGS_KEY, next);
    },
    enabled() {
      return Boolean(this.settings().token);
    },
    isPlaying() {
      const player = this.vm && this.vm.$store && this.vm.$store.state.AudioPlayer;
      return Boolean(player && player.playing);
    },
    /*! 安排一次同步；onlyIfDirty 时到点再看本机有没有没上传的改动，没有就不发请求。 */
    schedule(delay, reason, { onlyIfDirty = false } = {}) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.timer = null;
        if (onlyIfDirty && !this.dirty) return;
        this.sync({ reason });
      }, delay);
    },
    /*! 本机数据有变化时调用。播放中的进度和历史只记在本机、标记为待上传，
     * 等暂停、切歌、切走或关闭页面时再上传，避免每隔几十秒就在 Gist 里多一个版本；
     * 关注的改动和不在播放时的改动，5 秒后上传。 */
    changed(key) {
      if (this.applying || !SYNC_DATA_KEYS.has(key) || !this.enabled()) return;
      this.dirty = true;
      this.changeCount++;
      if (this.isPlaying() && key !== "favorites") return;
      this.schedule(SYNC_DEBOUNCE_MS, "change");
    },
    flush() {
      if (!this.dirty || !this.enabled()) return;
      clearTimeout(this.timer);
      this.timer = null;
      this.sync({ reason: "leave" });
    },
    pullSoon() {
      if (!this.enabled() || Date.now() - this.lastStart < SYNC_FOCUS_THROTTLE_MS) return;
      this.sync({ reason: "focus" });
    },
    setStatus(status) {
      this.status = status;
      try {
        healthMonitor.onSync(status, this.settings().lastSyncAt);
      } catch (err) {
        console.error(LOG_PREFIX, "自检", err);
      }
      for (const node of [...this.statusEls]) {
        if (!node.isConnected) this.statusEls.delete(node);
        else this.renderStatus(node);
      }
    },
    timeText(at) {
      const date = new Date(at), tag = LOCALE_INFO[currentLocale()].tag;
      const time = date.toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit" });
      if (date.toDateString() === new Date().toDateString()) return time;
      return `${date.toLocaleDateString(tag, { month: "numeric", day: "numeric" })} ${time}`;
    },
    renderStatus(node) {
      const { state, at, error } = this.status;
      const lastOk = this.settings().lastSyncAt;
      let text = tr("syncOff");
      if (this.enabled()) {
        if (state === "running") text = "";
        else if (state === "ok") text = tr("syncOk", this.timeText(at));
        else if (state === "error") text = `${syncErrorText(error)}${lastOk ? ` ${tr("syncLastOk", this.timeText(lastOk))}` : ""}`;
        else text = lastOk ? tr("syncLastOk", this.timeText(lastOk)) : "";
      }
      node.textContent = text;
      node.classList.toggle("aop-sync-error", state === "error" && this.enabled());
      if (node.aopRelabel) node.aopRelabel();
    },
    async findOrCreateGist(token) {
      for (let page = 1; page <= 5; page++) {
        const list = await gistRequest("GET", `https://api.github.com/gists?per_page=100&page=${page}`, { token });
        if (!Array.isArray(list)) throw syncError("data");
        const found = list.find((gist) => gist && gist.files && gist.files[SYNC_FILE]);
        if (found) return { id: parseGistId(found.id), created: false };
        if (list.length < 100) break;
      }
      const created = await gistRequest("POST", "https://api.github.com/gists", {
        token,
        body: { description: "asmr.one plus 同步数据（请勿公开）", public: false, files: { [SYNC_FILE]: { content: this.fileText(backupFeature.read()) } } }
      });
      const id = parseGistId(created && created.id);
      if (!id) throw syncError("data");
      return { id, created: true, revision: gistRevision(created) };
    },
    fileText(data) {
      return JSON.stringify({ format: "asmr-one-plus-backup", version: 1, scriptVersion: SCRIPT_VERSION, exportedAt: (/* @__PURE__ */ new Date()).toISOString(), data });
    },
    /*! 读 Gist 里的同步文件，sha 给定时读那一版。返回数据、写它的脚本版本和这一版的版本号；没有同步文件时返回 null。 */
    async readRemote(token, gistId, sha = "") {
      const gist = await gistRequest("GET", `https://api.github.com/gists/${gistId}${sha ? `/${sha}` : ""}?t=${Date.now()}`, { token });
      const file = gist && gist.files && gist.files[SYNC_FILE];
      if (!file) return null;
      let text = file.content;
      if (file.truncated || typeof text !== "string") {
        if (typeof file.raw_url !== "string") throw syncError("data");
        text = await gistRequest("GET", file.raw_url, { json: false });
      }
      let data, scriptVersion;
      try {
        data = backupFeature.parse(text);
        scriptVersion = JSON.parse(text).scriptVersion;
      } catch {
        throw syncError("data");
      }
      return { data, scriptVersion: typeof scriptVersion === "string" ? scriptVersion : null, revision: sha || gistRevision(gist) };
    },
    /*! 远端是 1.3.1 以前的版本写的：提醒一次把那台设备也更新。 */
    checkRemoteVersion(read) {
      if (!read || !versionBefore(read.scriptVersion, SYNC_MARKER_VERSION)) return;
      const version = read.scriptVersion || "?";
      if (this.oldDeviceNotified.has(version)) return;
      this.oldDeviceNotified.add(version);
      this.say(tr("syncOldDevice", version));
    },
    /*! 上传合并结果，返回最终写进 Gist 的数据。GitHub 返回的版本历史里，这次上传的上一版应是同步开始时读到的那一版；
     * 不是的话，说明另一台设备在这期间也上传了，这次上传覆盖了它。这时读回那一版，把它的改动合并进来再传一次。
     * 接口没给版本历史时不检查，和以前一样。 */
    async upload(token, gistId, merged, read) {
      let basis = read && read.data;
      let expected = read && read.revision;
      for (let attempt = 0; ; attempt++) {
        const saved = await gistRequest("PATCH", `https://api.github.com/gists/${gistId}`, { token, body: { files: { [SYNC_FILE]: { content: this.fileText(merged) } } } });
        const mine = gistRevision(saved), previous = gistRevision(saved, 1);
        if (!basis || !expected || !mine || !previous || mine === expected || previous === expected || attempt >= 2) return merged;
        const other = await this.readRemote(token, gistId, previous);
        if (!other) return merged;
        this.checkRemoteVersion(other);
        const combined = mergeSyncData(basis, merged, other.data, { remoteVersion: other.scriptVersion });
        if (stableJson(syncCore(combined)) === stableJson(syncCore(merged))) return merged;
        const now = backupFeature.read();
        const next = mergeSyncData(merged, now, combined);
        if (stableJson(syncCore(now)) !== stableJson(syncCore(next))) this.applyLocal(next);
        basis = merged;
        expected = mine;
        merged = next;
      }
    },
    /*! 把合并结果写回本机。写入期间不触发同步，写完通知各页面刷新。 */
    applyLocal(next) {
      this.applying = true;
      try {
        storage.set("history", next.history);
        storage.set("progress", next.progress);
        const before = storage.get("favorites", {}) || {};
        favoritesStore.save({ ...before, ...next.favorites, groups: { ...before.groups, ...next.favorites.groups } });
      } finally {
        this.applying = false;
      }
      progressStore.changed();
      if (historyView.container && historyView.container.isConnected) historyView.renderInto(historyView.container);
    },
    sync({ reason = "manual", manual = false } = {}) {
      if (!this.enabled()) return Promise.resolve(false);
      if (this.running) {
        this.again = true;
        return this.running;
      }
      this.lastStart = Date.now();
      clearTimeout(this.retryTimer);
      const startCount = this.changeCount;
      this.setStatus({ state: "running" });
      this.running = (async () => {
        const settings = this.settings();
        const token = settings.token;
        let gistId = settings.gistId;
        let read = null;
        if (!gistId) {
          const found = await this.findOrCreateGist(token);
          gistId = found.id;
          storage.remove(SYNC_BASE_KEY);
          this.saveSettings({ ...this.settings(), gistId });
          if (found.created) {
            read = { data: backupFeature.read(), scriptVersion: SCRIPT_VERSION, revision: found.revision };
          }
        }
        if (!read) read = await this.readRemote(token, gistId);
        this.checkRemoteVersion(read);
        const remote = read && read.data;
        const local = backupFeature.read();
        const storedBase = storage.get(SYNC_BASE_KEY, null);
        const base = storedBase && storedBase.gistId === gistId && storedBase.data && storedBase.data.favorites ? storedBase.data : null;
        let merged = remote ? mergeSyncData(base, local, remote, { remoteVersion: read.scriptVersion }) : local;
        const mergedCore = stableJson(syncCore(merged));
        if (stableJson(syncCore(local)) !== mergedCore) this.applyLocal(merged);
        /*! 播放中回到页面只拉取、不上传：本机改动留到暂停、切歌或离开页面时再传。
         * 这时同步基准记为 Gist 里的那份，下次上传时本机的新增和删除仍能正确合并过去。 */
        const pullOnly = reason === "focus" && remote && this.isPlaying();
        if (pullOnly) {
          storage.set(SYNC_BASE_KEY, { gistId, data: syncCore(remote) });
          if (stableJson(syncCore(remote)) !== mergedCore) this.dirty = true;
        } else {
          if (!remote || stableJson(syncCore(remote)) !== mergedCore) {
            merged = await this.upload(token, gistId, merged, read);
          }
          storage.set(SYNC_BASE_KEY, { gistId, data: syncCore(merged) });
          if (this.changeCount === startCount) this.dirty = false;
        }
        const now = Date.now();
        this.lastDone = now;
        this.saveSettings({ ...this.settings(), lastSyncAt: now });
        this.notifiedErrors.clear();
        this.setStatus({ state: "ok", at: now });
        if (manual) this.say(tr("syncDone"));
        return true;
      })().catch((error) => {
        console.error(LOG_PREFIX, "同步失败", error);
        this.lastDone = Date.now();
        this.setStatus({ state: "error", error, at: Date.now() });
        const kind = error && error.syncKind || "other";
        if (manual || !this.notifiedErrors.has(kind)) {
          this.notifiedErrors.add(kind);
          this.say(syncErrorText(error));
        }
        if (this.dirty && kind !== "token" && kind !== "notFound") {
          this.retryTimer = setTimeout(() => this.sync({ reason: "retry" }), SYNC_RETRY_MS);
        }
        return false;
      }).finally(() => {
        this.running = null;
        if (this.again) {
          this.again = false;
          this.schedule(SYNC_DEBOUNCE_MS, "again");
        }
      });
      return this.running;
    },
    /*! 保存前先用新令牌（和新 Gist ID）问一次 GitHub，确认能用才替换原来的设置。 */
    async verify(token, gistId) {
      const me = await gistRequest("GET", "https://api.github.com/user", { token, withScopes: true });
      if (me.scopes && !me.scopes.includes("gist")) throw syncError("scope");
      try {
        await gistRequest("GET", "https://api.github.com/gists?per_page=1", { token });
      } catch (error) {
        if (error && error.syncKind === "forbidden" && error.status === 403) throw syncError("scope", 403);
        throw error;
      }
      if (gistId) {
        const gist = await gistRequest("GET", `https://api.github.com/gists/${gistId}`, { token });
        const owner = gist && gist.owner && gist.owner.login, login = me.data && me.data.login;
        if (owner && login && owner.toLowerCase() !== login.toLowerCase()) throw syncError("notOwn");
      }
    },
    verifyReason(error) {
      switch (error && error.syncKind) {
        case "token": return tr("syncWhyToken");
        case "scope": return tr("syncWhyScope");
        case "notFound": return tr("syncWhyGist");
        case "notOwn": return tr("syncWhyNotOwn");
        case "forbidden": return tr("syncWhyForbidden");
        case "network": return tr("syncWhyNetwork");
        default: return tr("syncWhyOther", error && error.status || error && error.message || "?");
      }
    },
    panel() {
      const settings = this.settings();
      const token = el("input", { type: "password", class: "aop-sync-input", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": tr("syncTokenLabel"), placeholder: settings.token ? tr("syncTokenSaved", settings.token.slice(-4)) : tr("syncTokenPlaceholder") });
      const gist = el("input", { type: "text", class: "aop-sync-input", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": tr("syncGistLabel"), placeholder: tr("syncGistPlaceholder") });
      gist.value = settings.gistId || "";
      const status = el("p", { class: "aop-sync-status", role: "status" });
      this.statusEls.add(status);
      this.renderStatus(status);
      /*! 就地在状态行说明，不弹提示；下次同步状态变化时会被正常的状态文字替换。 */
      const note = (text, isError) => {
        status.textContent = text;
        status.classList.toggle("aop-sync-error", Boolean(isError));
      };
      let verifying = false;
      const save = async () => {
        if (verifying) return;
        const current = this.settings();
        const nextToken = token.value.trim() || current.token;
        if (!nextToken) return note(tr("syncNeedToken"), true);
        if (/\s/.test(nextToken) || nextToken.length > 300) return note(tr("syncBadToken"), true);
        const gistId = parseGistId(gist.value);
        if (gistId === null) return note(tr("syncBadGist"), true);
        verifying = true;
        note("", false);
        relabel();
        try {
          await this.verify(nextToken, gistId);
        } catch (error) {
          console.error(LOG_PREFIX, "令牌验证失败", error);
          verifying = false;
          relabel();
          return note(tr("syncVerifyFail", this.verifyReason(error), Boolean(current.token)), true);
        }
        const latest = this.settings();
        if (gistId !== (latest.gistId || "")) storage.remove(SYNC_BASE_KEY);
        this.saveSettings({ ...latest, token: nextToken, gistId });
        token.value = "";
        this.refreshPanels();
        this.sync({ reason: "save", manual: true });
      };
      const stop = async () => {
        if (!await uiConfirm(tr("syncStopConfirm"), { ok: tr("syncStop"), danger: true })) return;
        this.disable();
      };
      const field = (label, input) => el("label", { class: "aop-sync-field" }, [el("span", { class: "aop-sync-label" }, label), input]);
      /*! 两个折叠项共用一种展开行：文字在左，Material 的 chevron 在右，展开时旋转。 */
      const foldSummary = (text) => {
        const summary = el("summary", { class: "aop-sync-fold-head" }, [el("span", { class: "aop-sync-fold-title" }, text)]);
        const icon = markIcon("expand");
        if (icon && icon.classList) icon.classList.add("aop-sync-fold-icon");
        summary.append(icon);
        return summary;
      };
      /*! 只有一个主按钮：输入框里有新令牌或改了 Gist ID 时是“保存并同步”，否则是“立即同步”；还没存令牌时总是“保存并同步”。 */
      const pending = () => !settings.token || Boolean(token.value.trim()) || (gist.value.trim() || "") !== (settings.gistId || "");
      const primary = el("button", { type: "button", class: "aop-btn aop-sync-primary", "data-aop-sync-primary": "", onclick: () => pending() ? save() : this.sync({ reason: "manual", manual: true }) });
      /*! 验证或同步进行中：按钮里转圈、置灰，状态行不再重复说一遍。 */
      const relabel = () => {
        const busy = verifying || (this.status.state === "running" && this.enabled());
        const text = verifying ? tr("syncVerifying") : busy ? tr("syncRunning") : tr(pending() ? "syncSave" : "syncNow");
        primary.disabled = busy;
        primary.classList.toggle("aop-busy", busy);
        primary.setAttribute("aria-busy", String(busy));
        if (primary.dataset.label === `${busy}:${text}`) return;
        primary.dataset.label = `${busy}:${text}`;
        primary.replaceChildren(...busy ? [el("span", { class: "aop-spinner", "aria-hidden": "true" })] : [], text);
      };
      status.aopRelabel = relabel;
      token.addEventListener("input", relabel);
      gist.addEventListener("input", relabel);
      relabel();
      return el("section", { class: "aop-card aop-data-card aop-sync-card", "data-aop-sync": "" }, [
        el("div", { class: "aop-sync-body" }, [
          el("h2", { class: "aop-sync-title" }, tr("syncTitle")),
          el("p", { class: "aop-data-hint" }, tr("syncHint")),
          field(tr("syncTokenLabel"), token),
          el("div", { class: "aop-sync-folds" }, [(() => {
            /*! 分步说明：还没设置时默认展开，设置好后收起成一行。 */
            const steps = tr("syncGuideSteps");
            const guide = el("details", { class: "aop-sync-fold aop-sync-guide" }, [
              foldSummary(tr("syncGuideTitle")),
              el("ol", { class: "aop-sync-steps" }, steps.map((step, i) => el("li", {}, i === 1 ? [
                step[0],
                el("a", { href: "https://github.com/settings/tokens/new?scopes=gist&description=asmr.one%20plus%20sync", target: "_blank", rel: "noopener noreferrer" }, tr("syncGuideLink")),
                step[1]
              ] : step))),
              el("p", { class: "aop-sync-help" }, tr("syncGuideNote"))
            ]);
            if (!settings.token) guide.open = true;
            return guide;
          })(),
          (() => {
            const advanced = el("details", { class: "aop-sync-fold aop-sync-advanced" }, [foldSummary(tr("syncAdvanced")), el("div", { class: "aop-sync-fold-body" }, [field(tr("syncGistLabel"), gist)])]);
            if (settings.gistId && !settings.token) advanced.open = true;
            return advanced;
          })()]),
          status,
          el("div", { class: "aop-sync-actions" }, [
            primary,
            settings.token ? el("button", { type: "button", class: "aop-btn aop-data-button aop-data-danger", onclick: stop }, tr("syncStop")) : null
          ])
        ])
      ]);
    },
    /*! 停止本机同步：删除本机令牌和同步基准，Gist 和本机数据都保留。 */
    disable() {
      clearTimeout(this.timer);
      clearTimeout(this.retryTimer);
      this.timer = null;
      storage.remove(SYNC_SETTINGS_KEY);
      storage.remove(SYNC_BASE_KEY);
      this.dirty = false;
      this.setStatus({ state: "off" });
      this.refreshPanels();
    },
    refreshPanels() {
      for (const panel of pageWindow.document.querySelectorAll("[data-aop-sync]")) panel.replaceWith(this.panel());
    },
    init(vm) {
      this.vm = vm;
      GM_addStyle(`
        .aop-sync-card { margin: 0 0 16px; }
        .aop-sync-help { margin: -4px 0 0; font-size: 13px; line-height: 1.6; color: #666; max-width: 560px; }
        .body--dark .aop-sync-help { color: #aaa; }
        .aop-sync-help a { color: #1976d2; }
        .body--dark .aop-sync-help a { color: #90caf9; }
        @media (hover: none), (pointer: coarse) { .aop-sync-help a { padding: 9px 0; } }
        .aop-sync-body { display: flex; flex-direction: column; gap: 12px; padding: 20px; }
        .aop-sync-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
        .aop-sync-field { display: flex; flex-direction: column; gap: 4px; max-width: 560px; }
        .aop-sync-label { font-size: 13px; color: #888; }
        .aop-sync-input { box-sizing: border-box; width: 100%; min-height: 36px; padding: 6px 10px; border: 1px solid rgba(128,128,128,.5); border-radius: 4px; background: transparent; color: inherit; font: inherit; font-size: 14px; }
        .aop-sync-input:focus-visible { outline: 2px solid #1976d2; outline-offset: 1px; }
        .aop-sync-status { margin: 0; font-size: 13px; color: #888; min-height: 1em; }
        .aop-sync-status.aop-sync-error { color: #c10015; }
        .body--dark .aop-sync-status.aop-sync-error { color: #ff8a80; }
        .aop-sync-actions { display: flex; flex-wrap: wrap; gap: 12px; }
        .aop-sync-actions .aop-data-button { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 36px; padding: 6px 14px; font-size: 13px; background: transparent; color: inherit; border: 1px solid rgba(128,128,128,.5); }
        .aop-sync-actions .aop-data-danger { color: #c10015; border-color: currentColor; }
        .body--dark .aop-sync-actions .aop-data-danger { color: #ff8a80; }
        .aop-sync-primary { min-height: 36px; }
        @media (max-width: 700px) {
          .aop-sync-body { padding: 16px; }
          .aop-sync-actions { flex-direction: column; align-items: stretch; }
          .aop-sync-actions > * { width: 100%; }
        }
        @media (hover: none), (pointer: coarse) {
          .aop-sync-input { min-height: 44px; font-size: 16px; }
          .aop-sync-actions .aop-btn { min-height: 44px; }
        }
      `);
      if (typeof GM_registerMenuCommand === "function") GM_registerMenuCommand(tr("syncNow"), () => this.sync({ reason: "manual", manual: true }));
      pageWindow.document.addEventListener("visibilitychange", () => {
        if (pageWindow.document.visibilityState === "hidden") this.flush();
        else this.pullSoon();
      });
      pageWindow.addEventListener("focus", () => this.pullSoon());
      pageWindow.addEventListener("pagehide", () => this.flush());
      if (vm.$store && typeof vm.$store.watch === "function") {
        /*! 暂停后 2 秒、切歌后 5 秒上传播放中积攒的改动（切歌稍等一会儿，让新音轨的开始记录也一起上传）。 */
        vm.$store.watch((state) => Boolean(state.AudioPlayer && state.AudioPlayer.playing), (playing) => {
          if (playing || !this.dirty || !this.enabled()) return;
          this.schedule(SYNC_PAUSE_DELAY_MS, "pause");
        });
        vm.$store.watch((state) => {
          const track = currentTrack(state);
          return track ? track.hash : null;
        }, () => {
          if (this.enabled()) this.schedule(SYNC_DEBOUNCE_MS, "track", { onlyIfDirty: true });
        });
      }
      if (this.enabled()) this.sync({ reason: "start" });
    }
  };
  /*! 在“数据管理”页面标题下方（备份和清除操作之前）加上同步设置。 */
  (() => {
    const render = dataManagementFeature.renderInto;
    dataManagementFeature.renderInto = function(container) {
      render.call(this, container);
      const head = container.querySelector(".aop-head");
      if (head) head.after(syncFeature.panel());
      else container.prepend(syncFeature.panel());
    };
  })();
  /*! 所有脚本数据都经过 storage 写入；在这里监听写入，数据变化后安排同步。 */
  (() => {
    const set = storage.set, remove = storage.remove;
    storage.set = function(key, value) {
      set.call(this, key, value);
      syncFeature.changed(key);
    };
    storage.remove = function(key) {
      remove.call(this, key);
      syncFeature.changed(key);
    };
  })();
  /*! ===== 字幕标记：给音轨里的位置做记号，在记号之间来回跳 =====
   * 标记按条保存在 aop:marks（{ id: { hash, title, t, note, createdAt, updatedAt } }），
   * 和历史、进度一样进入“导出全部数据”和多设备同步；同一音轨的其他格式按去扩展名的标题认作同一条。
   * 旧版在 aop:mark-returns 里记过“跳转前的位置”，这个功能已去掉，启动时顺手删掉旧数据。 */
  var MARKS_KEY = "marks";
  var MARKS_LIMIT = 5e3;
  var MARK_NOTE_MAX = 500;
  var MARK_RETURNS_KEY = "mark-returns";
  var MARK_LEAVE_MS = 180;
  Object.assign(MESSAGES["zh-CN"], {
    marksTitle: "字幕标记",
    marksButton: "字幕和标记",
    marksMenu: "打开字幕标记",
    marksTab: (n) => n ? `标记 ${n}` : "标记",
    marksSubtitlesTab: "字幕",
    marksEmpty: "还没有标记",
    marksMore: "更多操作",
    marksClearTrackConfirm: (n) => `删除这条音轨的 ${n} 个标记？`,
    marksDeleteAll: "全部删除",
    marksClearOk: "删除",
    marksDelete: "删除标记",
    marksNoTrack: "先播放一条音轨再使用字幕标记",
    marksNoSubtitles: "这条音轨没有字幕",
    marksChooseSubtitle: "选择字幕文件",
    marksLocalFailed: "这个文件读不出字幕",
    marksOffset: "时间偏移",
    marksOffsetHint: "正数让字幕提前出现，负数让字幕推后；每条音轨分别记住",
    marksOffsetLess: "偏移减 0.3 秒",
    marksOffsetMore: "偏移加 0.3 秒",
    marksOffsetValue: "偏移秒数",
    marksSearch: "搜索字幕",
    marksSearchEmpty: "没有找到匹配的字幕",
    marksPin: "标记这一句",
    marksUnpin: "取消这一句的标记",
    marksClose: "关闭",
    marksClearHint: (n) => `字幕标记（${n} 个）`,
    marksClear: "清除全部字幕标记",
    marksClearConfirm: (n) => `删除全部 ${n} 个字幕标记？此操作不能撤销。`,
    marksCleared: "字幕标记已清除",
    marksOldDevice: (version) => `另一台设备还在用旧版 asmr.one plus（${version}），字幕标记不会同步到那台设备。把它更新到 ${SCRIPT_VERSION} 后就会同步。`,
    backupBadMark: "备份里的字幕标记格式不正确"
  });
  Object.assign(MESSAGES.en, {
    marksTitle: "Subtitle marks",
    marksButton: "Subtitles and marks",
    marksMenu: "Open subtitle marks",
    marksTab: (n) => n ? `Marks ${n}` : "Marks",
    marksSubtitlesTab: "Subtitles",
    marksEmpty: "No marks yet",
    marksMore: "More actions",
    marksClearTrackConfirm: (n) => `Delete ${plural(n, "mark", "marks")} on this track?`,
    marksDeleteAll: "Delete all",
    marksClearOk: "Delete",
    marksDelete: "Delete mark",
    marksNoTrack: "Play a track first to use subtitle marks",
    marksNoSubtitles: "This track has no subtitles",
    marksChooseSubtitle: "Choose subtitle file",
    marksLocalFailed: "Couldn't read subtitles from this file",
    marksOffset: "Time offset",
    marksOffsetHint: "Positive shows subtitles earlier, negative later; saved for each track",
    marksOffsetLess: "Offset −0.3 s",
    marksOffsetMore: "Offset +0.3 s",
    marksOffsetValue: "Offset in seconds",
    marksSearch: "Search subtitles",
    marksSearchEmpty: "No matching lines",
    marksPin: "Mark this line",
    marksUnpin: "Remove the mark on this line",
    marksClose: "Close",
    marksClearHint: (n) => `Subtitle marks (${n})`,
    marksClear: "Clear all subtitle marks",
    marksClearConfirm: (n) => `Delete all ${plural(n, "subtitle mark", "subtitle marks")}? This can’t be undone.`,
    marksCleared: "Subtitle marks cleared",
    marksOldDevice: (version) => `Another device still runs an old asmr.one plus (${version}), so subtitle marks won't sync to it. Update it to ${SCRIPT_VERSION} and they will.`,
    backupBadMark: "A subtitle mark in the backup is invalid"
  });
  Object.assign(MESSAGES.ja, {
    marksTitle: "字幕マーク",
    marksButton: "字幕とマーク",
    marksMenu: "字幕マークを開く",
    marksTab: (n) => n ? `マーク ${n}` : "マーク",
    marksSubtitlesTab: "字幕",
    marksEmpty: "マークはまだありません",
    marksMore: "その他の操作",
    marksClearTrackConfirm: (n) => `このトラックの ${n} 件のマークを削除しますか？`,
    marksDeleteAll: "すべて削除",
    marksClearOk: "削除",
    marksDelete: "マークを削除",
    marksNoTrack: "トラックを再生してから字幕マークを使ってください",
    marksNoSubtitles: "このトラックには字幕がありません",
    marksChooseSubtitle: "字幕ファイルを選択",
    marksLocalFailed: "このファイルから字幕を読み込めません",
    marksOffset: "タイミング調整",
    marksOffsetHint: "プラスで字幕が早く、マイナスで遅く表示されます。トラックごとに保存されます",
    marksOffsetLess: "調整 −0.3 秒",
    marksOffsetMore: "調整 +0.3 秒",
    marksOffsetValue: "調整（秒）",
    marksSearch: "字幕を検索",
    marksSearchEmpty: "一致する字幕がありません",
    marksPin: "この行をマーク",
    marksUnpin: "この行のマークを外す",
    marksClose: "閉じる",
    marksClearHint: (n) => `字幕マーク（${n} 件）`,
    marksClear: "字幕マークをすべて削除",
    marksClearConfirm: (n) => `字幕マーク ${n} 件をすべて削除しますか？元に戻せません。`,
    marksCleared: "字幕マークを削除しました",
    marksOldDevice: (version) => `別の端末で古い asmr.one plus（${version}）が使われていて、字幕マークはその端末に同期されません。${SCRIPT_VERSION} に更新すると同期されます。`,
    backupBadMark: "バックアップの字幕マークの形式が正しくありません"
  });
  var MARK_ICONS = {
    subtitles: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM4 12h4v2H4v-2zm10 6H4v-2h10v2zm6 0h-4v-2h4v2zm0-4H10v-2h10v2z"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.74 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z"/></svg>',
    more: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4m0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4m0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15-5-2.18L7 18V5h10v13z"/></svg>',
    bookmarkFilled: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2z"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>',
    remove: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>',
    expand: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6z"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>',
    add: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>'
  };
  function markIcon(name, className = "aop-mark-icon") {
    const node = el("span", { class: className, "aria-hidden": "true" });
    node.innerHTML = MARK_ICONS[name];
    return node;
  }
  function markId() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
  /*! 标记上限：超过时按更新时间只留最新的。没超过时原样返回同一个对象。 */
  function pruneMarks(all) {
    const keys = Object.keys(all || {});
    if (keys.length <= MARKS_LIMIT) return all;
    keys.sort((a, b) => (all[b].updatedAt || 0) - (all[a].updatedAt || 0));
    return Object.fromEntries(keys.slice(0, MARKS_LIMIT).map((key) => [key, all[key]]));
  }
  /*! 同一 hash，或同一作品里去扩展名后同名的音轨（mp3 / wav 等不同格式），都算这条音轨的标记。 */
  function sameMarkTrack(mark, track) {
    if (!mark || !track || !track.hash) return false;
    if (mark.hash === track.hash) return true;
    const base = titleKey(track.title);
    return Boolean(base) && String(mark.hash).split("/")[0] === String(track.hash).split("/")[0] && titleKey(mark.title) === base;
  }
  /*! 备份与同步共用的标记校验。严格模式（导入文件）遇到坏记录报错，宽松模式（本机数据）跳过并计数。 */
  function cleanMarks(value, { lenient = false } = {}) {
    let skipped = 0;
    if (value == null) return { marks: {}, skipped };
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      if (lenient) return { marks: {}, skipped };
      throw new Error(tr("backupBadMark"));
    }
    let entries = Object.entries(value);
    if (entries.length > MARKS_LIMIT * 2) {
      if (!lenient) throw new Error(tr("backupBadMark"));
      entries = entries.sort(([, a], [, b]) => (b?.updatedAt || 0) - (a?.updatedAt || 0)).slice(0, MARKS_LIMIT * 2);
    }
    const number = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER;
    const marks = {};
    for (const [id, item] of entries) {
      const ok = /^[a-z0-9_-]{1,40}$/i.test(id) && item && typeof item === "object" && !Array.isArray(item) &&
        typeof item.hash === "string" && item.hash.length <= 530 && /^\d+\/[^\s]{1,512}$/.test(item.hash) &&
        number(item.t) && number(item.updatedAt) &&
        (item.title == null || typeof item.title === "string" && item.title.length <= 2048) &&
        (item.note == null || typeof item.note === "string" && item.note.length <= MARK_NOTE_MAX) &&
        (item.line == null || typeof item.line === "string" && item.line.length <= MARK_NOTE_MAX) &&
        (item.createdAt == null || number(item.createdAt));
      if (!ok) {
        if (!lenient) throw new Error(tr("backupBadMark"));
        skipped++;
        continue;
      }
      marks[id] = { hash: item.hash, title: item.title || "", t: item.t, note: item.note || "", createdAt: item.createdAt || item.updatedAt, updatedAt: item.updatedAt };
      if (item.line) marks[id].line = item.line;
    }
    return { marks: pruneMarks(marks), skipped };
  }
  /*! 没有同步基准时（导入、第一次同步）的合并：两边的标记都保留，同一条取更新时间较新的。 */
  function unionMarks(local, remote) {
    const result = { ...local };
    for (const [id, mark] of Object.entries(remote || {})) {
      if (!result[id] || (mark.updatedAt || 0) > (result[id].updatedAt || 0)) result[id] = mark;
    }
    return pruneMarks(result);
  }
  var marksStore = {
    listeners: new Set(),
    all() {
      const value = storage.get(MARKS_KEY, {});
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    },
    write(all) {
      storage.set(MARKS_KEY, pruneMarks(all));
      this.changed();
    },
    forTrack(track, all = this.all()) {
      return Object.entries(all).filter(([, mark]) => sameMarkTrack(mark, track)).map(([id, mark]) => ({ id, ...mark })).sort((a, b) => a.t - b.t);
    },
    /*! 同一作品里其他音轨的标记，按音轨分组，组内按时间排。 */
    otherTracks(track, all = this.all()) {
      const workId = String(track.hash).split("/")[0];
      const groups = new Map();
      for (const [id, mark] of Object.entries(all)) {
        if (String(mark.hash).split("/")[0] !== workId || sameMarkTrack(mark, track)) continue;
        const key = titleKey(mark.title) || mark.hash;
        if (!groups.has(key)) groups.set(key, { title: mark.title || mark.hash.split("/").slice(1).join("/"), marks: [] });
        groups.get(key).marks.push({ id, ...mark });
      }
      for (const group of groups.values()) group.marks.sort((a, b) => a.t - b.t);
      return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title, void 0, { numeric: true }));
    },
    near(track, t, within = 1.5) {
      return this.forTrack(track).find((mark) => Math.abs(mark.t - t) <= within) || null;
    },
    /*! line 是标记那一刻的字幕原文，给“本作品别的音轨”那几组显示用（那时读不到那条音轨的字幕）。 */
    add(track, t, note = "", line = "") {
      const all = this.all(), now = Date.now(), id = markId();
      all[id] = { hash: track.hash, title: track.title || "", t: Math.max(0, Math.round(t * 100) / 100), note: String(note || "").trim().slice(0, MARK_NOTE_MAX), createdAt: now, updatedAt: now };
      line = String(line || "").trim().slice(0, MARK_NOTE_MAX);
      if (line) all[id].line = line;
      this.write(all);
      return id;
    },
    update(id, patch) {
      const all = this.all();
      if (!all[id]) return false;
      all[id] = { ...all[id], ...patch, updatedAt: Date.now() };
      this.write(all);
      return true;
    },
    remove(id) {
      const all = this.all(), mark = all[id];
      if (!mark) return null;
      delete all[id];
      this.write(all);
      return mark;
    },
    restore(id, mark) {
      const all = this.all();
      all[id] = { ...mark, updatedAt: Date.now() };
      this.write(all);
    },
    removeMany(ids) {
      const all = this.all();
      let n = 0;
      for (const id of ids) if (all[id]) {
        delete all[id];
        n++;
      }
      if (n) this.write(all);
      return n;
    },
    count() {
      return Object.keys(this.all()).length;
    },
    clearAll() {
      storage.remove(MARKS_KEY);
      this.changed();
    },
    changed() {
      for (const fn of this.listeners) {
        try {
          fn();
        } catch (err) {
          console.error(LOG_PREFIX, err);
        }
      }
    },
    onChange(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }
  };
  /*! 字幕正文解析：网站给的可能是 LRC，也可能是 VTT / SRT 原文。只取每句的开始时间和文字。 */
  function cueSeconds(text) {
    const match = String(text).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?/);
    if (!match) return null;
    return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + (match[4] ? Number(`0.${match[4]}`) : 0);
  }
  function parseSubtitleLines(text) {
    const source = String(text || "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    const lines = [];
    if (/-->/.test(source)) {
      for (const block of source.split(/\n{2,}/)) {
        const rows = block.split("\n");
        const at = rows.findIndex((row) => row.includes("-->"));
        if (at < 0) continue;
        const start = cueSeconds(rows[at].split("-->")[0]);
        const body = rows.slice(at + 1).join(" ").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
        if (start != null && body) lines.push({ t: start, text: body });
      }
    } else {
      for (const row of source.split("\n")) {
        const tags = [...row.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
        if (!tags.length) continue;
        const body = row.replace(/\[[^\]]*\]/g, "").replace(/<[^>]*>/g, "").trim();
        if (!body) continue;
        for (const tag of tags) lines.push({ t: Number(tag[1]) * 60 + Number(tag[2]) + (tag[3] ? Number(`0.${tag[3]}`) : 0), text: body });
      }
    }
    return lines.sort((a, b) => a.t - b.t);
  }
  /*! 某个时间点正在显示的那句：开始时间不晚于 t 的最后一句（二分查找）。 */
  function lineIndexAt(lines, t) {
    let low = 0, high = lines.length - 1, found = -1;
    while (low <= high) {
      const mid = low + high >> 1;
      if (lines[mid].t <= t + 0.05) {
        found = mid;
        low = mid + 1;
      } else high = mid - 1;
    }
    return found;
  }
  /*! 原生播放器的 audio 元素。找组件要遍历整棵组件树，找到后缓存，组件销毁后再找。 */
  var cachedAudioComponent = null;
  function audioComponent(vm) {
    if (cachedAudioComponent && !cachedAudioComponent._isDestroyed) return cachedAudioComponent;
    cachedAudioComponent = findAudioComponent(vm);
    return cachedAudioComponent;
  }
  /*! 找网站正在用的播放元素：页面上可能同时有 audio 和 video，优先取真正带着音频地址的那个。 */
  function findMedia(vm) {
    const component = audioComponent(vm);
    const hasSource = (m) => !!(m && (m.currentSrc || m.getAttribute?.("src") || m.querySelector?.("source[src]")));
    const candidates = [component?.player?.media, component?.$el?.querySelector?.("audio"), ...pageWindow.document.querySelectorAll("audio, video#mediaVideo")].filter(Boolean);
    return candidates.find(hasSource) || candidates[0] || null;
  }
  /*! 跳到某个时间：直接设播放元素的 currentTime，只设一次。
   * 不提交网站的 WANT_SEEK：按真站上的表现推断，它记下的目标时间会在音频下一次“可以播放”时（缓冲完、重新加载后）再被套用一遍，
   * 结果是跳转当场不动，之后又一次次被拉回同一个位置，听起来就是在反复重播。 */
  function seekPlayer(vm, t) {
    const media = findMedia(vm);
    if (!media || !Number.isFinite(t)) return;
    try {
      media.currentTime = Math.max(0, t);
    } catch {
    }
  }
  /*! 网站底部那条字幕的紫色：用样式表直接改成蓝色，脚本一启动就生效，字幕第一次出现时已经是蓝色。
   * 先按 Quasar 的 text-purple 类名覆盖；脚本第一次在页面上认出那条字幕后，把它的选择器记下来，以后一启动就一起覆盖。 */
  var lyricColor = {
    KEY: "lyric-selector",
    style: null,
    rules(selector) {
      return `${selector} { color: var(--q-color-primary, #1976d2) !important; }
      .body--dark ${selector.split(",").map((part) => part.trim()).join(", .body--dark ")} { color: #90caf9 !important; }`;
    },
    selector() {
      const learned = storage.get(this.KEY, "");
      return ["[class*=\"text-purple\"]:not(.q-drawer *):not(.q-tab):not(.q-item)", "[data-aop-lyric-recolor]", ...typeof learned === "string" && learned ? [learned] : []].join(", ");
    },
    install() {
      const doc = pageWindow.document;
      if (!this.style) {
        this.style = doc.createElement("style");
        this.style.setAttribute("data-aop-lyric-color", "");
        (doc.head || doc.documentElement).append(this.style);
      }
      this.style.textContent = this.rules(this.selector());
    },
    /*! 记下的选择器要稳：有 id 用 id，否则用最多三层祖先的类名，且在页面上最多命中两个元素。 */
    learn(host) {
      const doc = pageWindow.document;
      const part = (node) => {
        if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) return `#${node.id}`;
        const classes = [...node.classList].filter((cls) => /^[A-Za-z][\w-]*$/.test(cls) && !/^(aop-|q-ripple|text-purple)/.test(cls)).slice(0, 3);
        return classes.length ? `${node.tagName.toLowerCase()}.${classes.join(".")}` : node.tagName.toLowerCase();
      };
      const chain = [];
      for (let node = host; node && node !== doc.body && chain.length < 3; node = node.parentElement) {
        chain.unshift(part(node));
        if (chain[0].startsWith("#")) break;
        const selector = chain.join(" > ");
        try {
          const hits = doc.querySelectorAll(selector);
          if (hits.length <= 2 && [...hits].includes(host) && /[.#]/.test(selector)) {
            if (storage.get(this.KEY, "") !== selector) {
              storage.set(this.KEY, selector);
              this.install();
            }
            return selector;
          }
        } catch (err) {
          return null;
        }
      }
      return null;
    }
  };
  function isPurple(color) {
    const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color || "");
    if (!m) return false;
    const [r, g, b] = m.slice(1, 4).map((v) => v / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (!d || d / max < 0.35) return false;
    let h = max === r ? (g - b) / d % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
    return h >= 255 && h <= 320;
  }
  var marksFeature = {
    name: "subtitle-marks",
    vm: null,
    hash: null,
    isOpen: false,
    tab: "marks",
    query: "",
    root: null,
    parts: null,
    lineRows: [],
    lineCache: { text: null, offset: 0, lines: [] },
    liveScheduled: false,
    scanScheduled: false,
    lastScan: 0,
    track() {
      return this.vm ? currentTrack(this.vm.$store.state) : null;
    },
    position() {
      const media = findMedia(this.vm);
      const t = media && Number.isFinite(media.currentTime) && media.readyState > 0 ? media.currentTime : this.vm.$store.state.AudioPlayer?.currentTime;
      return Number.isFinite(t) ? Math.max(0, t) : 0;
    },
    subtitleText() {
      const audio = audioComponent(this.vm);
      if (audio && typeof audio.lyricContent === "string" && audio.lyricContent) return audio.lyricContent;
      const track = this.track();
      const lyric = track?.availableLyrics?.[track.selectedLyricIndex];
      return typeof lyric?.content === "string" ? lyric.content : "";
    },
    /*! 字幕偏移（面板底部的 ±0.3s，写的是网站自己的 subtitleOffset）：网站显示用“字幕时间 − 偏移”，这里一样换算成音频时间，点句跳转也用它。 */
    lines() {
      const text = this.subtitleText();
      const ap = this.vm?.$store?.state?.AudioPlayer;
      const offset = Number(ap?.subtitleOffset) || 0;
      if (text !== this.lineCache.text || offset !== this.lineCache.offset) {
        const parsed = text ? parseSubtitleLines(text) : [];
        this.lineCache = { text, offset, lines: offset ? parsed.map((line) => ({ ...line, t: Math.max(0, line.t - offset) })) : parsed };
      }
      return this.lineCache.lines;
    },
    lineText(t) {
      const lines = this.lines();
      const index = lineIndexAt(lines, t);
      return index >= 0 ? lines[index].text : "";
    },
    /*! 网站显示当前字幕那一行用的是紫色，和面板的蓝色不一致：找到正在显示这句字幕、颜色偏紫的元素，改成站点蓝。 */
    /*! 作品文件树里每个文件所在的文件夹（按 hash），用来判断字幕和音轨是不是在同一个文件夹。每部作品只取一次。 */
    folders: { workId: "", map: null, loading: null },
    folderOf(node) {
      const map = this.folders.map;
      return map && node && typeof node.hash === "string" && map.has(node.hash) ? map.get(node.hash) : null;
    },
    loadFolders(track) {
      const workId = typeof track?.hash === "string" && track.hash.includes("/") ? track.hash.split("/")[0] : "";
      if (!workId || this.folders.workId === workId) return;
      const state = { workId, map: null, loading: null };
      this.folders = state;
      state.loading = apiGet(this.vm, `tracks/${workId}?v=2`).then((tree) => {
        const map = new Map();
        const walk = (nodes, path) => {
          for (const node of nodes || []) {
            if (node?.type === "folder") walk(node.children, [...path, String(node.title || "")]);
            else if (node && typeof node.hash === "string") map.set(node.hash, path);
          }
        };
        walk(tree, []);
        if (this.folders === state) {
          state.map = map;
          this.refresh();
        }
      }).catch((err) => console.warn(LOG_PREFIX, "读取作品文件夹失败", err));
    },
    lyricEls: [],
    lyricText: "",
    /*! 网站底部的字幕条：脚本认出过的那个元素，或记下的选择器命中的元素，不算弹窗、抽屉和菜单里的。 */
    barHost() {
      const doc = pageWindow.document;
      const learned = storage.get(lyricColor.KEY, "");
      for (const selector of ["[data-aop-lyric-recolor]", "#lyricsBar", ...typeof learned === "string" && learned ? [learned] : []]) {
        let hits;
        try {
          hits = doc.querySelectorAll(selector);
        } catch {
          continue;
        }
        for (const node of hits) {
          if (node.isConnected && !node.closest("[data-aop-mark-sheet], .q-dialog, .q-drawer, .q-menu")) return node;
        }
      }
      return null;
    },
    /*! 点到的是不是字幕条：认出过的字幕条元素，或者文字正好是字幕文件里某一句的元素（弹窗、抽屉、菜单和文件列表里的不算）。 */
    isBarTarget(target) {
      const host = this.barHost();
      if (host && host.contains(target)) return true;
      const norm = (text) => String(text || "").replace(/\s+/g, " ").trim();
      const texts = new Set(this.lines().map((line) => norm(line.text)).filter(Boolean));
      for (let node = target, depth = 0; node && node !== pageWindow.document.body && depth < 4; node = node.parentElement, depth += 1) {
        if (node.closest("[data-aop-mark-sheet], .q-dialog, .q-drawer, .q-menu, .q-list, input, textarea, button, a")) return false;
        if (texts.has(norm(node.textContent))) return true;
      }
      return false;
    },
    /*! 字幕条正在显示的句子是不是 audio 时间那一句（前后差一点点也算）。认不出字幕条或它显示的不是字幕文件里的句子时返回 null。 */
    barMatches(t) {
      const host = this.barHost();
      const norm = (text) => String(text || "").replace(/\s+/g, " ").trim();
      const shown = host ? norm(host.textContent) : "";
      if (!shown || !Number.isFinite(t)) return null;
      const lines = this.lines();
      if (!lines.some((line) => norm(line.text) === shown)) return null;
      return [0, -0.8, 0.8].some((d) => norm(this.lineText(Math.max(0, t + d))) === shown);
    },
    recolorLyric(t) {
      const text = this.lineText(Number.isFinite(t) ? t : this.position()).trim();
      if (!text || text === this.lyricText) return;
      this.lyricText = text;
      this.lyricEls = this.lyricEls.filter((node) => node.isConnected);
      if (this.lyricEls.length) return;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeValue.trim() !== text) continue;
        const host = node.parentElement;
        if (!host || host.closest("[data-aop-mark-sheet], .q-dialog, .aop-marks-layer, input, textarea")) continue;
        if (isPurple(getComputedStyle(host).color)) {
          host.setAttribute("data-aop-lyric-recolor", "");
          lyricColor.learn(host);
          this.lyricEls.push(host);
        }
      }
    },
    jump(t) {
      if (!this.track()) return;
      seekPlayer(this.vm, t);
      this.refresh();
    },
    addAt(t) {
      const track = this.track();
      if (!track || marksStore.near(track, t, 0.5)) return;
      marksStore.add(track, t, "", this.lineText(t));
    },
    /*! 单条删除直接删：那一行先淡出收起，再从列表里去掉。 */
    removeMark(mark) {
      const row = this.parts && this.parts.body.querySelector(`[data-aop-mark="${mark.id}"]`);
      if (!row || pageWindow.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return void marksStore.remove(mark.id);
      if (row.classList.contains("aop-marks-leaving")) return;
      row.style.height = `${row.offsetHeight}px`;
      void row.offsetHeight;
      row.classList.add("aop-marks-leaving");
      setTimeout(() => marksStore.remove(mark.id), MARK_LEAVE_MS);
    },
    /*! 标题栏 ⋮：加载本地字幕。网站原来的字幕界面不再打开，选字幕、加载字幕都在这个面板里做。 */
    menuItems() {
      const track = this.track();
      if (!track || !Array.isArray(track.availableLyrics)) return [];
      return [{ label: tr("playerLoadSubtitles"), onSelect: () => this.pickLocalSubtitle() }];
    },
    /*! 字幕文件在“字幕”页右上角显示和切换（和网站原来的字幕弹窗一样，只有一个文件时也显示当前文件）。 */
    /*! 网站给的字幕列表是整部作品的；这里只留和这条音轨同名的文件（去掉扩展名比较），
     * 不同文件夹里同名、同内容的只留一个，标签只写能区分它们的部分（语言、格式、文件夹）。 */
    lyricChoices() {
      const track = this.track();
      const all = Array.isArray(track?.availableLyrics) ? track.availableLyrics : [];
      const index = track?.selectedLyricIndex ?? -1;
      const base = (name) => String(name || "").toLowerCase().trim().replace(/\.(vtt|lrc|srt|ass)$/i, "").replace(/\.(mp3|wav|flac|m4a|aac|ogg|opus|mp4)$/i, "");
      const key = base(track?.title);
      const rest = (lyric) => {
        const name = String(lyric?.title || lyric?.name || "");
        const ext = (name.match(/\.(vtt|lrc|srt|ass)$/i)?.[1] || "").toUpperCase();
        const stem = base(name);
        const extra = key && stem.startsWith(key) ? stem.slice(key.length).replace(/^[.\s_-]+/, "") : "";
        return { ext, extra, stem };
      };
      const matches = (lyric, i) => {
        if (i === index || lyric?.aopLocal) return true;
        const { stem, extra } = rest(lyric);
        return !!key && stem.startsWith(key) && (stem === key || /^[.\s_-]/.test(stem.slice(key.length))) && extra.length <= 12;
      };
      this.loadFolders(track);
      const home = this.folderOf(track);
      const sameDir = (lyric) => !!home && !!this.folderOf(lyric) && this.folderOf(lyric).join("/") === home.join("/");
      let named = [];
      all.forEach((lyric, i) => {
        if (lyric && matches(lyric, i)) named.push({ lyric, i });
      });
      /*! 音轨所在文件夹里有同名字幕时只用那里的，别的文件夹（比如无 SE 版）的同名字幕不列出来。 */
      if (named.some((c) => !c.lyric.aopLocal && sameDir(c.lyric))) named = named.filter((c) => c.lyric.aopLocal || sameDir(c.lyric));
      const picked = [];
      for (const c of named) {
        const { lyric, i } = c;
        const same = picked.find((p) => {
          const a = p.lyric, ac = typeof a.content === "string" && a.content, bc = typeof lyric.content === "string" && lyric.content;
          if (ac && bc) return ac === bc;
          const fa = this.folderOf(a), fb = this.folderOf(lyric);
          if (fa && fb && fa.join("/") !== fb.join("/")) return false;
          return base(a.title || a.name) === base(lyric.title || lyric.name);
        });
        if (!same) picked.push({ lyric, i });
        else if (i === index) Object.assign(same, { lyric, i });
      }
      const labels = picked.map(({ lyric }) => {
        if (lyric.aopLocal) return String(lyric.title || lyric.name || "");
        const { ext, extra } = rest(lyric);
        return [extra, ext].filter(Boolean).join(" · ") || ext || String(lyric.title || "");
      });
      const clashes = (list, n) => list.some((label, m) => m !== n && label === list[n]);
      const withDir = labels.map((label, n) => {
        if (!clashes(labels, n)) return label;
        const dir = this.folderOf(picked[n].lyric);
        return dir && dir.length ? `${dir[dir.length - 1]} · ${label}` : label;
      });
      const withPath = withDir.map((label, n) => {
        if (!clashes(withDir, n)) return label;
        const dir = this.folderOf(picked[n].lyric);
        return dir && dir.length > 1 ? `${dir.join(" / ")} · ${labels[n]}` : String(picked[n].lyric.title || label);
      });
      picked.forEach((c, n) => {
        const before = withPath.slice(0, n).filter((label) => label === withPath[n]).length;
        c.label = before ? `${withPath[n]} (${before + 1})` : withPath[n];
      });
      /*! 当前选中的是别的文件夹里的同名字幕时，换成音轨所在文件夹里的那份。 */
      if (picked.length && !picked.some((c) => c.i === index) && named.length < all.filter((l, i) => l && matches(l, i)).length && track && track.aopFolderPicked !== track.hash) {
        track.aopFolderPicked = track.hash;
        const target = picked[0].i;
        setTimeout(() => this.selectLyric(target), 0);
      }
      return { track, list: picked, index };
    },
    openLyricMenu(anchor) {
      if (aopMenu.isOpenFor(anchor)) return aopMenu.close(true);
      const { list, index } = this.lyricChoices();
      aopMenu.open(anchor, {
        items: list.map((c) => ({ value: c.i, label: c.label, checked: c.i === index })),
        onPick: (i) => this.selectLyric(i)
      });
    },
    selectLyric(i) {
      const store = this.vm.$store, ap = store.state.AudioPlayer;
      const qi = ap.queueIndex, track = ap.queue?.[qi];
      const lyric = track?.availableLyrics?.[i];
      if (!lyric || track.selectedLyricIndex === i) return;
      /*! 网站自己的字幕选择也是改这条音轨的 selectedLyricIndex；正文已有就直接交给播放器，没有就由字幕同步去下载。 */
      track.selectedLyricIndex = i;
      if (typeof lyric.content === "string" && lyric.content) store.commit("AudioPlayer/SET_LYRIC_CONTENT", { content: lyric.content, forQueueIndex: qi, forSelectedLyricIndex: i });
      progressFeature.syncSubtitles?.("SET_LYRIC_INDEX");
      this.refresh();
    },
    /*! 时间偏移：写网站自己的 AudioPlayer.subtitleOffset，网站字幕条和这个面板都按“字幕时间 − 偏移”换算，正数字幕提前。
     * 每条音轨的偏移存在 aop:subtitle-offsets（只存本机，不进备份和同步，最多 2000 条，满了先丢最早的）；
     * 切换音轨时换成那条音轨存的值，没存过就是 0。 */
    OFFSET_KEY: "subtitle-offsets",
    OFFSET_LIMIT: 2e3,
    applyingOffset: false,
    siteOffset() {
      return Number(this.vm?.$store?.state?.AudioPlayer?.subtitleOffset) || 0;
    },
    savedOffset(track) {
      const map = storage.get(this.OFFSET_KEY, {});
      const value = track && map && typeof map === "object" ? Number(map[track.hash]) : 0;
      return Number.isFinite(value) ? value : 0;
    },
    saveOffset(track, value) {
      if (!track || typeof track.hash !== "string") return;
      const old = storage.get(this.OFFSET_KEY, {});
      const map = old && typeof old === "object" ? { ...old } : {};
      delete map[track.hash];
      if (value) map[track.hash] = value;
      const keys = Object.keys(map);
      for (const key of keys.slice(0, Math.max(0, keys.length - this.OFFSET_LIMIT))) delete map[key];
      storage.set(this.OFFSET_KEY, map);
    },
    /*! 网站偏移的 mutation 载荷没在真站核对过：先按“新值”提交，读回来不对就直接写 state（Vue 照样响应）。 */
    applyOffset(value) {
      const store = this.vm?.$store, ap = store?.state?.AudioPlayer;
      if (!ap) return;
      const target = Math.round(value * 100) / 100;
      if (Math.abs(this.siteOffset() - target) < 1e-6) return;
      this.applyingOffset = true;
      try {
        if (store._mutations?.["AudioPlayer/SET_SUBTITLE_OFFSET"]) store.commit("AudioPlayer/SET_SUBTITLE_OFFSET", target);
        if (Math.abs(this.siteOffset() - target) > 1e-6) ap.subtitleOffset = target;
      } catch (err) {
        console.warn(LOG_PREFIX, "设置字幕偏移失败", err);
        ap.subtitleOffset = target;
      } finally {
        this.applyingOffset = false;
      }
      progressFeature.syncSubtitles?.("SET_LYRIC_INDEX");
    },
    setOffset(value) {
      const track = this.track();
      if (!track || !Number.isFinite(value)) return;
      const clean = Math.max(-600, Math.min(600, Math.round(value * 100) / 100));
      this.saveOffset(track, clean);
      this.applyOffset(clean);
      this.refresh();
    },
    applyTrackOffset() {
      const track = this.track();
      if (track) this.applyOffset(this.savedOffset(track));
    },
    formatOffset(value) {
      const rounded = Math.round(value * 100) / 100;
      const text = rounded.toFixed(Math.abs(rounded * 10 - Math.round(rounded * 10)) < 1e-6 ? 1 : 2);
      return `${text === "-0.0" ? "0.0" : text}s`;
    },
    renderOffset() {
      const foot = this.parts?.foot;
      if (!foot) return;
      const track = this.track();
      /*! 偏移栏只在“字幕”页、这条音轨有字幕时显示。 */
      const show = this.tab === "subtitles" && !!track && this.lines().length > 0;
      foot.hidden = !show;
      if (!show) return;
      if (!this.parts.offsetInput) {
        const input = el("input", { type: "text", inputmode: "decimal", class: "aop-marks-offset-value", "data-aop-offset-value": "", "aria-label": tr("marksOffsetValue"), title: tr("marksOffsetHint"), autocomplete: "off", spellcheck: "false" });
        /*! 输入框接受“0.6”“-1.2s”“+0,5”这类写法；清空或写错就恢复成当前值，不改偏移。 */
        const commit = () => {
          const raw = String(input.value).replace(/[sS秒\s]/g, "").replace(/[−–]/, "-").replace(",", ".");
          const value = raw ? Number(raw) : NaN;
          if (Number.isFinite(value)) this.setOffset(value);
          input.value = this.formatOffset(this.siteOffset());
        };
        input.addEventListener("change", commit);
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
            input.blur();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            input.value = this.formatOffset(this.siteOffset());
            input.blur();
          }
        });
        const step = (delta, label, text) => el("button", { type: "button", class: "aop-marks-offset-step", title: tr(label), "aria-label": tr(label), onclick: () => this.setOffset(this.siteOffset() + delta) }, text);
        foot.replaceChildren(
          el("span", { class: "aop-marks-offset-label", title: tr("marksOffsetHint") }, tr("marksOffset")),
          step(-0.3, "marksOffsetLess", "−0.3s"),
          input,
          step(0.3, "marksOffsetMore", "+0.3s")
        );
        this.parts.offsetInput = input;
      }
      const input = this.parts.offsetInput;
      if (pageWindow.document.activeElement !== input) input.value = this.formatOffset(this.siteOffset());
    },
    /*! 网站原来的字幕弹窗（不管从哪里打开：网站按钮、网站字幕条、别的脚本的按钮）一出现就藏起来、用网站自己的方法关掉，改开这个面板。
     * 认法：弹窗里有网站的 -0.3s 和 +0.3s 偏移按钮，或者有 3 个以上 [mm:ss.xx] 时间戳对得上正在播的字幕。
     * 关不掉的（找不到 QDialog，也找不到关闭按钮）就不动它，网站弹窗照常显示。 */
    redirected: new WeakSet(),
    isSiteSubtitleDialog(dialog) {
      /*! 脚本自己的确认框（uiDialog，类名 aop-dialog）也是 Quasar 弹窗，先排除。 */
      if (!dialog || dialog.matches(".aop-dialog") || dialog.querySelector(".aop-dialog, [data-aop-mark-sheet]")) return false;
      const text = dialog.textContent || "";
      if (/[-−]\s?0\.3\s?s/.test(text) && /\+\s?0\.3\s?s/.test(text)) return true;
      const stampPattern = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]$/;
      /*! 只有时间戳时还要对得上正在播的字幕，免得把别的字幕预览当成播放器的字幕弹窗。网站弹窗显示的是原始时间，面板的句子减过偏移。 */
      const lines = this.lines(), offset = this.siteOffset();
      if (!lines.length) return false;
      let stamps = 0;
      for (const node of dialog.querySelectorAll("div, span, p, small, time")) {
        if (node.childElementCount) continue;
        const match = node.textContent.trim().match(stampPattern);
        if (!match) continue;
        const t = Number(match[1]) * 60 + Number(match[2]) + (match[3] ? Number(`0.${match[3]}`) : 0);
        const at = Math.max(0, t - offset);
        if (lines.some((line) => Math.abs(line.t - at) < 0.06) && ++stamps >= 3) return true;
      }
      return false;
    },
    /*! 关网站弹窗的办法：优先调 QDialog 的 hide()（.q-dialog 是 QDialog 挂到 body 上的那层，组件在它的上级），其次点弹窗里的关闭按钮。 */
    closerOf(dialog) {
      for (let vm = dialog.__vue__; vm; vm = vm.$parent) {
        if (vm.$options?.name === "QDialog" && typeof vm.hide === "function") return () => vm.hide();
      }
      const inner = [...dialog.querySelectorAll("*")].find((node) => node.__vue__);
      let depth = 0;
      for (let c = inner?.__vue__; c && depth < 30; c = c.$parent, depth += 1) {
        if (c.$options?.name === "QDialog" && typeof c.hide === "function") return () => c.hide();
      }
      const close = [...dialog.querySelectorAll(".q-btn, button")].find((b) => b.querySelector(".q-icon")?.textContent.trim() === "close");
      return close ? () => close.click() : null;
    },
    redirectSiteDialog(dialog) {
      if (this.redirected.has(dialog) || !dialog.isConnected || !this.track()) return;
      if (!this.isSiteSubtitleDialog(dialog)) return;
      const closer = this.closerOf(dialog);
      if (!closer) return;
      this.redirected.add(dialog);
      dialog.setAttribute("data-aop-site-subs", "");
      try {
        closer();
      } catch (err) {
        console.warn(LOG_PREFIX, "关闭网站字幕弹窗失败", err);
      }
      if (!this.isOpen) setTimeout(() => {
        if (!this.isOpen) this.open("subtitles");
      }, 0);
    },
    watchSiteDialogs() {
      const doc = pageWindow.document;
      const check = (mutations) => {
        const dialogs = new Set();
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            const element = node.nodeType === 1 ? node : node.parentElement;
            if (!element || element.closest("[data-aop-mark-sheet]")) continue;
            const dialog = element.closest(".q-dialog") || (element.querySelector ? element.querySelector(".q-dialog") : null);
            if (dialog) dialogs.add(dialog);
          }
        }
        for (const dialog of dialogs) this.redirectSiteDialog(dialog);
      };
      new MutationObserver(check).observe(doc.body, { childList: true, subtree: true });
      for (const dialog of doc.querySelectorAll(".q-dialog")) this.redirectSiteDialog(dialog);
    },
    pickLocalSubtitle() {
      const input = el("input", { type: "file", accept: ".vtt,.lrc,.srt,text/vtt", hidden: "" });
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return;
        const track = this.track();
        if (!track || !Array.isArray(track.availableLyrics)) return;
        try {
          const text = decodeSubtitle(new Uint8Array(await file.arrayBuffer()));
          if (!parseSubtitleLines(text).length) throw new Error("empty");
          if (this.track() !== track) return;
          track.availableLyrics.push({ title: file.name, type: "text", content: text, aopLocal: true });
          this.tab = "subtitles";
          this.selectLyric(track.availableLyrics.length - 1);
        } catch (err) {
          notify(this.vm, tr("marksLocalFailed"));
        }
      });
      pageWindow.document.body.append(input);
      input.click();
    },
    openMenu(anchor) {
      if (aopMenu.isOpenFor(anchor)) return aopMenu.close(true);
      const items = this.menuItems();
      if (items.length) aopMenu.open(anchor, { items });
    },
    /*! 全部删除：只删当前这条音轨的标记，先确认。 */
    async clearMarks() {
      const track = this.track();
      if (!track) return;
      const list = marksStore.forTrack(track);
      if (!list.length) return;
      this.root?.classList.add("aop-marks-under");
      let ok = false;
      try {
        ok = await uiConfirm(tr("marksClearTrackConfirm", list.length), { ok: tr("marksClearOk"), danger: true });
      } finally {
        this.root?.classList.remove("aop-marks-under");
      }
      if (ok) marksStore.removeMany(list.map((m) => m.id));
    },
    playLine(line) {
      if (!this.track()) return;
      seekPlayer(this.vm, line.t);
      const ap = this.vm.$store.state.AudioPlayer;
      if (ap && !ap.playing && this.vm.$store._mutations?.["AudioPlayer/WANT_PLAY"]) this.vm.$store.commit("AudioPlayer/WANT_PLAY");
      /*! 点的那一句本来就在眼前，高亮直接移过去，列表不跟着滚。 */
      this.currentLineT = line.t;
      const row = this.lineRows.find((r) => r.aopLine === line);
      if (row) {
        this.currentRow?.classList.remove("aop-marks-current");
        row.classList.add("aop-marks-current");
        this.currentRow = row;
      }
    },
    toggleLine(line) {
      const track = this.track();
      if (!track) return;
      const existing = marksStore.near(track, line.t, 0.5);
      if (existing) marksStore.remove(existing.id);
      else this.addAt(line.t);
    },
    open(tab) {
      if (!this.track()) return notify(this.vm, tr("marksNoTrack"));
      if (tab) this.tab = tab;
      else if (!this.tabChosen) this.tab = this.lines().length ? "subtitles" : "marks";
      this.isOpen = true;
      if (!this.historyToken) {
        const history = pageWindow.history;
        try {
          const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const state = history.state && typeof history.state === "object" ? history.state : {};
          history.pushState({ ...state, aopMarks: token }, "");
          this.historyToken = token;
        } catch (err) {
          console.warn(LOG_PREFIX, "记录面板历史失败", err);
        }
      }
      this.suppressFollow = true;
      this.build();
      this.suppressFollow = false;
      this.scrollToCurrent();
    },
    historyToken: null,
    close() {
      this.isOpen = false;
      /*! 用关闭按钮、Esc 或点遮罩关掉时，把打开时多留的那一步退掉；地址已经变了（中途跳了页面）就不动历史。 */
      const token = this.historyToken;
      this.historyToken = null;
      if (token && pageWindow.history.state?.aopMarks === token) pageWindow.history.back();
      if (this.root) {
        this.root.remove();
        this.root = null;
        this.parts = null;
      }
    },
    build() {
      const doc = pageWindow.document;
      if (!this.root) {
        this.root = el("div", { class: "aop-marks-layer", "data-aop-mark-sheet": "" });
        doc.body.append(this.root);
      }
      const tabs = el("div", { class: "aop-marks-tabs", role: "tablist" });
      const body = el("div", { class: "aop-marks-body" });
      for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) body.addEventListener(type, () => { this.userScrollAt = Date.now(); }, { passive: true });
      const foot = el("div", { class: "aop-marks-offset", "data-aop-offset": "", hidden: "" });
      const more = el("button", { type: "button", class: "aop-marks-close aop-marks-more", "data-aop-marks-more": "", "aria-haspopup": "menu", title: tr("marksMore"), "aria-label": tr("marksMore") }, markIcon("more"));
      more.addEventListener("click", () => this.openMenu(more));
      const sheet = el("div", { class: "aop-marks-sheet", role: "dialog", "aria-modal": "true", "aria-label": tr("marksTitle") }, [
        el("div", { class: "aop-marks-head" }, [
          el("div", { class: "aop-marks-heading" }, el("h2", {}, tr("marksTitle"))),
          more,
          el("button", { type: "button", class: "aop-marks-close", title: tr("marksClose"), "aria-label": tr("marksClose"), onclick: () => this.close() }, markIcon("close"))
        ]),
        tabs,
        body,
        foot
      ]);
      this.parts = { tabs, body, more, foot, offsetInput: null, search: null, lineList: null };
      this.root.replaceChildren(el("div", { class: "aop-marks-backdrop", onclick: () => this.close() }), sheet);
      this.refresh();
    },
    /*! 重画面板内容（标记变化、切换音轨、切换标签页时）；保留滚动位置和搜索框。 */
    refresh() {
      if (!this.isOpen || !this.parts) return;
      const track = this.track();
      if (!track) return this.close();
      const { tabs, body, more } = this.parts;
      const marks = marksStore.forTrack(track);
      more.hidden = !this.menuItems().length;
      const tab = (id, label) => el("button", { type: "button", role: "tab", class: "aop-marks-tab", "aria-selected": String(this.tab === id), onclick: () => {
        if (this.tab === id) return;
        this.tab = id;
        this.tabChosen = true;
        this.parts.body.scrollTop = 0;
        this.suppressFollow = true;
        this.refresh();
        this.suppressFollow = false;
        this.scrollToCurrent();
      } }, label);
      tabs.replaceChildren(tab("subtitles", tr("marksSubtitlesTab")), tab("marks", tr("marksTab", marks.length)));
      if (this.tab === "marks" && marks.length) tabs.append(el("button", { type: "button", class: "aop-marks-delete-all", "data-aop-marks-delete-all": "", onclick: () => this.clearMarks() }, tr("marksDeleteAll")));
      const choices = this.lyricChoices();
      if (this.tab === "subtitles" && choices.list.length) {
        const current = choices.list.find((c) => c.i === choices.index);
        const pick = el("button", { type: "button", class: "aop-marks-lyric-pick", "data-aop-lyric-pick": "", "aria-haspopup": "menu", title: tr("marksChooseSubtitle"), "aria-label": tr("marksChooseSubtitle") }, [
          el("span", { class: "aop-marks-lyric-name" }, current ? current.label : tr("marksChooseSubtitle")),
          markIcon("expand")
        ]);
        pick.addEventListener("click", () => this.openLyricMenu(pick));
        tabs.append(pick);
      }
      const scroll = body.scrollTop;
      if (this.tab === "marks") this.renderMarks(body, track, marks);
      else this.renderSubtitles(body, track, marks);
      body.scrollTop = scroll;
      this.renderOffset();
    },
    markRow(mark) {
      const text = this.lineText(mark.t) || mark.line || mark.note || "";
      return el("div", { class: "aop-marks-row", "data-aop-mark": mark.id }, [
        el("button", { type: "button", class: "aop-marks-jump", onclick: () => {
          this.jump(mark.t);
        } }, [
          el("span", { class: "aop-marks-time" }, formatTime(mark.t)),
          el("span", { class: "aop-marks-text" }, text)
        ]),
        el("button", { type: "button", class: "aop-marks-tool aop-marks-danger", title: tr("marksDelete"), "aria-label": tr("marksDelete"), onclick: () => this.removeMark(mark) }, markIcon("remove"))
      ]);
    },
    /*! 只列当前这条音轨的标记，按时间顺序。 */
    renderMarks(body, track, marks) {
      this.lineRows = [];
      if (!marks.length) return body.replaceChildren(el("p", { class: "aop-marks-empty" }, tr("marksEmpty")));
      body.replaceChildren(...marks.map((mark) => this.markRow(mark)));
    },
    renderSubtitles(body, track, marks) {
      const lines = this.lines();
      if (!lines.length) {
        this.lineRows = [];
        return body.replaceChildren(el("p", { class: "aop-marks-empty" }, tr("marksNoSubtitles")));
      }
      if (!this.parts.search) {
        this.parts.search = el("input", { type: "search", class: "aop-marks-search", placeholder: tr("marksSearch"), "aria-label": tr("marksSearch"), enterkeyhint: "search" });
        this.parts.search.value = this.query;
        this.parts.search.addEventListener("input", () => {
          this.query = this.parts.search.value;
          this.refresh();
        });
      }
      const query = this.query.trim().toLowerCase();
      /*! 搜索框和列表分开放：输入时只换列表，搜索框不离开页面，输入法和焦点都不会断。 */
      if (this.parts.search.parentNode !== body || !this.parts.lineList) {
        this.parts.lineList = el("div", { class: "aop-marks-lines" });
        body.replaceChildren(this.parts.search, this.parts.lineList);
      }
      const list = this.parts.lineList;
      const rows = [];
      this.lineRows = [];
      for (const line of lines) {
        if (query && !line.text.toLowerCase().includes(query)) continue;
        const marked = marks.some((mark) => Math.abs(mark.t - line.t) <= 0.5);
        /*! 点一句 = 跳到这一句播放；点右边的书签 = 标记 / 取消标记（空心未标记，实心已标记）。 */
        const row = el("div", { class: `aop-marks-line${marked ? " aop-marks-marked" : ""}` }, [
          el("button", { type: "button", class: "aop-marks-jump", onclick: () => this.playLine(line) }, [
            el("span", { class: "aop-marks-time" }, formatTime(line.t)),
            el("span", { class: "aop-marks-text" }, line.text)
          ]),
          el("button", {
            type: "button", class: "aop-marks-tool aop-marks-pin", "aria-pressed": String(marked), title: tr(marked ? "marksUnpin" : "marksPin"), "aria-label": tr(marked ? "marksUnpin" : "marksPin"),
            onclick: (event) => {
              event.stopPropagation();
              this.toggleLine(line);
            }
          }, markIcon(marked ? "bookmarkFilled" : "bookmark"))
        ]);
        row.aopLine = line;
        this.lineRows.push(row);
        rows.push(row);
      }
      if (!rows.length) rows.push(el("p", { class: "aop-marks-empty" }, tr("marksSearchEmpty")));
      list.replaceChildren(...rows);
      this.currentRow = null;
      this.live();
    },
    /*! 播放中：正在播的那一句高亮，并跟着滚动；用户刚手动滚过列表就先不跟。 */
    currentRow: null,
    userScrollAt: 0,
    currentLineT: null,
    live() {
      const current = this.currentLineRow();
      if (current === this.currentRow) return current;
      this.currentRow?.classList.remove("aop-marks-current");
      current?.classList.add("aop-marks-current");
      this.currentRow = current;
      /*! 只有播放走到下一句时才跟着滚；列表重画（比如点了标记）不滚。 */
      const lineT = current ? current.aopLine.t : null;
      const moved = lineT !== this.currentLineT;
      this.currentLineT = lineT;
      const body = this.parts?.body;
      if (moved && !this.suppressFollow && current && body && Date.now() - this.userScrollAt > 4e3 && !this.query.trim()) {
        const rowBox = current.getBoundingClientRect(), bodyBox = body.getBoundingClientRect();
        const top = body.scrollTop + rowBox.top - bodyBox.top - body.clientHeight / 2 + rowBox.height / 2;
        if (Math.abs(body.scrollTop - top) > 4) {
          if (typeof body.scrollTo === "function") body.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
          else body.scrollTop = Math.max(0, top);
        }
      }
      return current;
    },
    scheduleLive() {
      if (this.liveScheduled || !this.isOpen || this.tab !== "subtitles") return;
      this.liveScheduled = true;
      setTimeout(() => {
        this.liveScheduled = false;
        this.live();
      }, 300);
    },
    currentLineRow() {
      if (!this.isOpen || !this.parts) return null;
      const t = this.position();
      let current = null;
      for (const row of this.lineRows) {
        if (row.aopLine.t <= t + 0.05) current = row;
        else break;
      }
      return current;
    },
    scrollToCurrent() {
      const current = this.currentLineRow();
      this.currentLineT = current ? current.aopLine.t : null;
      if (current && typeof current.scrollIntoView === "function") current.scrollIntoView({ block: "center" });
    },
    /*! 播放器按钮：网站的“字幕”按钮换成我们的按钮（同位置、同图标、带标记数角标），点开字幕和标记面板。
     * 网站原来的按钮还在 DOM 里，只是藏起来不再用：选字幕文件、加载本地字幕都在面板里做。 */
    ensureButtons() {
      const doc = pageWindow.document;
      for (const button of doc.querySelectorAll("[data-aop-marks-btn]")) {
        const previous = button.previousElementSibling;
        if (!previous || !previous.matches(".q-btn") || playerButtonContext(previous)?.icon !== "subtitles") button.remove();
      }
      for (const button of doc.querySelectorAll(".q-btn")) {
        if (button.hasAttribute("data-aop-marks-btn") || button.nextElementSibling?.hasAttribute("data-aop-marks-btn")) continue;
        if (playerButtonContext(button)?.icon !== "subtitles") continue;
        const clone = button.cloneNode(true);
        clone.removeAttribute("id");
        clone.removeAttribute("aria-describedby");
        clone.setAttribute("data-aop-marks-btn", "");
        clone.setAttribute("type", "button");
        clone.classList.remove("q-btn--active", "text-primary", "q-focusable--focused");
        /*! 没有字幕的音轨上，网站会把「字幕」按钮置灰禁用；书签按钮不跟着禁用，外观照抄旁边的普通按钮。 */
        const sibling = button.previousElementSibling;
        if (sibling && sibling.matches(".q-btn") && !sibling.matches(".disabled, [disabled]")) clone.className = sibling.className;
        clone.classList.remove("disabled", "q-btn--active", "q-focusable--focused");
        clone.removeAttribute("disabled");
        clone.removeAttribute("aria-disabled");
        clone.setAttribute("tabindex", "0");
        if (!clone.querySelector(".q-icon")) clone.replaceChildren(markIcon("subtitles"));
        clone.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.open();
        }, true);
        button.after(clone);
      }
      const label = tr("marksButton");
      for (const button of doc.querySelectorAll("[data-aop-marks-btn]")) {
        if (button.getAttribute("title") !== label) button.setAttribute("title", label);
        if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
        const track = this.track();
        const count = track ? marksStore.forTrack(track).length : 0;
        if (button.dataset.count !== String(count)) button.dataset.count = String(count);
      }
    },
    /*! 网站自己的字幕弹窗没被换掉时（关不掉，或者字幕标记以外的原因留下来）的后备：在每句旁边加一个书签按钮，点一下标记/取消，不会跳转。
     * 面板结构未知时（找不到 3 个以上 [mm:ss.xx] 时间戳）什么都不做。 */
    enhanceSitePanels() {
      const track = this.track();
      if (!track) return;
      const marks = marksStore.forTrack(track);
      const stampPattern = /^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]$/;
      for (const dialog of pageWindow.document.querySelectorAll(".q-dialog")) {
        if (dialog.querySelector("[data-aop-mark-sheet]") || dialog.hasAttribute("data-aop-site-subs")) continue;
        const stamps = [];
        for (const node of dialog.querySelectorAll("div, span, p, small, time")) {
          if (node.childElementCount || node.closest("[data-aop-line-pin]")) continue;
          const match = node.textContent.trim().match(stampPattern);
          if (match) stamps.push([node, Number(match[1]) * 60 + Number(match[2]) + (match[3] ? Number(`0.${match[3]}`) : 0)]);
        }
        if (stamps.length < 3) continue;
        for (const [stamp, t] of stamps) {
          const line = stamp.parentElement;
          if (!line) continue;
          let pin = line.querySelector(":scope > [data-aop-line-pin]");
          if (!pin) {
            pin = el("button", { type: "button", class: "aop-line-pin", "data-aop-line-pin": "" });
            for (const type of ["click", "mousedown", "touchstart", "pointerdown"]) {
              pin.addEventListener(type, (event) => {
                event.stopPropagation();
                if (type === "click") {
                  event.preventDefault();
                  const text = [...line.childNodes].filter((node) => node !== stamp && node !== pin).map((node) => node.textContent).join(" ").replace(/\s+/g, " ").trim();
                  this.toggleLine({ t: Number(pin.dataset.t), text });
                }
              }, true);
            }
            line.classList.add("aop-line-pin-host");
            line.append(pin);
          }
          const marked = marks.some((mark) => Math.abs(mark.t - t) <= 0.5);
          if (pin.dataset.t !== String(t) || pin.dataset.marked !== String(marked) || pin.dataset.locale !== currentLocale()) {
            pin.dataset.t = String(t);
            pin.dataset.marked = String(marked);
            pin.dataset.locale = currentLocale();
            pin.innerHTML = MARK_ICONS[marked ? "bookmarkFilled" : "bookmark"];
            pin.setAttribute("title", tr(marked ? "marksUnpin" : "marksPin"));
            pin.setAttribute("aria-label", tr(marked ? "marksUnpin" : "marksPin"));
            pin.setAttribute("aria-pressed", String(marked));
          }
        }
      }
    },
    scan() {
      if (this.scanScheduled) return;
      this.scanScheduled = true;
      const wait = Math.max(0, 600 - (Date.now() - this.lastScan));
      setTimeout(() => {
        this.scanScheduled = false;
        this.lastScan = Date.now();
        try {
          this.ensureButtons();
          this.enhanceSitePanels();
        } catch (err) {
          console.error(LOG_PREFIX, "字幕标记按钮", err);
        }
      }, wait);
    },
    init(vm) {
      this.vm = vm;
      const store = vm.$store;
      GM_addStyle(MARKS_CSS);
      if (storage.get(MARK_RETURNS_KEY, null) != null) storage.remove(MARK_RETURNS_KEY);
      this.hash = currentTrack(store.state)?.hash || null;
      store.subscribe((mutation, state) => {
        if (!mutation.type.startsWith("AudioPlayer/")) return;
        const track = currentTrack(state);
        const hash = track ? track.hash : null;
        if (hash !== this.hash) {
          this.hash = hash;
          this.applyTrackOffset();
          if (this.isOpen) {
            if (this.parts?.search) this.parts.search.value = this.query = "";
            this.refresh();
          }
          this.scan();
        }
        /*! 偏移只从这个面板改。网站或别的脚本改了（比如网站换音轨时自己清零），换回这条音轨存的值，不当成用户设的值记下来。 */
        if (mutation.type === "AudioPlayer/SET_SUBTITLE_OFFSET" && !this.applyingOffset) this.applyTrackOffset();
        if (["AudioPlayer/SET_LYRIC_CONTENT", "AudioPlayer/SET_LYRIC_INDEX", "AudioPlayer/SET_SUBTITLE_OFFSET"].includes(mutation.type)) {
          if (this.isOpen && this.tab === "subtitles") this.refresh();
          this.scan();
        }
        if (mutation.type === "AudioPlayer/SET_CURRENT_TIME") {
          this.recolorLyric(state.AudioPlayer.currentTime);
          this.scheduleLive();
        }
      });
      marksStore.onChange(() => {
        this.refresh();
        this.scan();
      });
      onLocaleChange(() => {
        if (this.isOpen) this.build();
        this.scan();
      });
      /*! 双击（手机上是连点两下）网站底部的字幕条：打开字幕页并定位到当前句。
       * 字幕条上的单击和双击都不再交给网站，免得弹出网站原来的字幕弹窗；漏过去的由 watchSiteDialogs 换成这个面板。 */
      let lastBarClick = 0;
      const onBar = (event) => {
        if (event.button !== 0 || !(event.target instanceof pageWindow.Element)) return false;
        if (!this.track() || !this.lines().length || !this.isBarTarget(event.target)) return false;
        event.preventDefault();
        event.stopPropagation();
        return true;
      };
      pageWindow.document.addEventListener("click", (event) => {
        if (!onBar(event) || this.isOpen) return;
        const now = Date.now();
        if (now - lastBarClick < 400) {
          lastBarClick = 0;
          this.open("subtitles");
        } else lastBarClick = now;
      }, true);
      pageWindow.document.addEventListener("dblclick", (event) => {
        if (onBar(event) && !this.isOpen) this.open("subtitles");
      }, true);
      /*! 手机返回键：面板打开时在浏览器历史里多留一步（地址不变），返回键先关面板，网站不会后退。 */
      pageWindow.addEventListener("popstate", () => {
        if (!this.isOpen || !this.historyToken) return;
        if (pageWindow.history.state?.aopMarks === this.historyToken) return;
        this.historyToken = null;
        this.close();
      });
      pageWindow.document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !this.isOpen || event.defaultPrevented || aopMenu.current) return;
        if (this.root?.classList.contains("aop-marks-under")) return;
        this.close();
      });
      new MutationObserver(() => this.scan()).observe(pageWindow.document.body, { childList: true, subtree: true });
      this.watchSiteDialogs();
      /*! 启动时把偏移设成当前音轨存的值（没存过是 0）。 */
      this.applyTrackOffset();
      if (typeof GM_registerMenuCommand === "function") GM_registerMenuCommand(tr("marksMenu"), () => this.open());
      this.scan();
    }
  };
  var MARKS_CSS = `
      .aop-marks-layer { position: fixed; inset: 0; z-index: 7000; display: flex; align-items: center; justify-content: center; }
      .aop-marks-layer.aop-marks-under { z-index: 5000; }
      .aop-marks-backdrop { position: absolute; inset: 0; background: rgba(0,0,0,.35); }
      .aop-marks-sheet { position: relative; display: flex; flex-direction: column; width: min(560px, calc(100vw - 32px)); max-height: min(80vh, 760px);
        background: #fff; color: #222; border-radius: 8px; box-shadow: 0 6px 30px rgba(0,0,0,.3); overflow: hidden; }
      .body--dark .aop-marks-sheet { background: #1d1d1d; color: #eee; }
      .aop-mark-icon { display: inline-flex; font-size: 20px; line-height: 1; flex: none; }
      .aop-marks-head { display: flex; align-items: flex-start; gap: 8px; padding: 14px 8px 8px 18px; }
      .aop-marks-heading { flex: 1; min-width: 0; }
      .aop-marks-heading h2 { margin: 0; font-size: 18px; line-height: 26px; font-weight: 500; color: inherit; }
      .aop-marks-close { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; flex: none;
        border: none; border-radius: 50%; background: none; color: inherit; cursor: pointer; }
      .aop-marks-close:hover { background: rgba(128,128,128,.12); }
      .aop-marks-tabs { display: flex; gap: 4px; padding: 0 12px; border-bottom: 1px solid rgba(128,128,128,.2); }
      .aop-marks-tab { padding: 10px 12px; border: none; border-bottom: 2px solid transparent; margin-bottom: -1px; background: none;
        color: #888; font-size: 14px; cursor: pointer; }
      .aop-marks-tab[aria-selected="true"] { color: #1976d2; border-bottom-color: currentColor; font-weight: 500; }
      .body--dark .aop-marks-tab[aria-selected="true"] { color: #90caf9; }
      .aop-marks-body { flex: 1 1 auto; min-height: 120px; overflow-y: auto; overscroll-behavior: contain; padding: 6px 0; }
      .aop-marks-empty { margin: 0; padding: 28px 24px; color: #888; font-size: 14px; line-height: 1.6; text-align: center; }
      .aop-marks-row, .aop-marks-line { display: flex; align-items: center; gap: 2px; padding: 0 6px 0 8px; }
      .aop-marks-row:hover, .aop-marks-line:hover { background: rgba(128,128,128,.06); }
      .aop-marks-jump { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 12px; padding: 10px 8px; border: none; background: none;
        color: inherit; text-align: left; font-size: 14px; line-height: 1.5; cursor: pointer; }
      .aop-marks-time { flex: none; min-width: 48px; color: #1976d2; font-variant-numeric: tabular-nums; font-size: 13px; }
      .body--dark .aop-marks-time { color: #90caf9; }
      .aop-marks-text { min-width: 0; overflow-wrap: anywhere; }
      .aop-marks-tool { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; flex: none;
        border: none; border-radius: 50%; background: none; color: #888; cursor: pointer; }
      .aop-marks-tool:hover { background: rgba(128,128,128,.12); color: inherit; }
      .aop-marks-danger:hover { color: #c10015; }
      .body--dark .aop-marks-danger:hover { color: #ff8a80; }
      .aop-marks-search { display: block; box-sizing: border-box; width: calc(100% - 32px); margin: 4px 16px 6px; padding: 8px 12px;
        border: 1px solid rgba(128,128,128,.4); border-radius: 18px; background: transparent; color: inherit; font-size: 14px; }
      .aop-marks-search:focus { outline: 2px solid #1976d2; outline-offset: -1px; }
      .aop-marks-layer button:focus-visible { outline: 2px solid #1976d2; outline-offset: -2px; }
      .aop-marks-tabs { align-items: center; }
      .aop-marks-delete-all { margin-left: auto; padding: 6px 10px; border: none; border-radius: 4px; background: none; color: #c10015; font-size: 13px; cursor: pointer; }
      .body--dark .aop-marks-delete-all { color: #ff8a80; }
      .aop-marks-pin { flex: none; color: #8a8a8a; opacity: 1; }
      .aop-marks-marked .aop-marks-pin { color: #1976d2; }
      .body--dark .aop-marks-pin { color: #9e9e9e; }
      .body--dark .aop-marks-marked .aop-marks-pin { color: #90caf9; }
      .aop-marks-lyric-pick { display: inline-flex; align-items: center; gap: 2px; max-width: 220px; margin-left: auto; padding: 0 6px 0 10px; min-height: 32px; border: none; border-radius: 4px; background: none; color: inherit; font-size: 13px; cursor: pointer; }
      .aop-marks-lyric-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
      .aop-marks-offset { display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 8px 14px; border-top: 1px solid rgba(128,128,128,.2); font-size: 13px; }
      .aop-marks-offset[hidden] { display: none; }
      .aop-marks-offset-label { margin-right: auto; color: #888; }
      .aop-marks-offset-step { min-width: 52px; min-height: 32px; padding: 0 8px; border: none; border-radius: 4px; background: none; color: inherit; font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; cursor: pointer; }
      .aop-marks-offset-step:hover { background: rgba(128,128,128,.12); }
      .aop-marks-offset-value { box-sizing: border-box; width: 72px; height: 32px; padding: 0 8px; border: 1px solid rgba(128,128,128,.4); border-radius: 4px; background: transparent; color: inherit; font-size: 13px; text-align: center; font-variant-numeric: tabular-nums; }
      .aop-marks-offset-value:focus { outline: 2px solid #1976d2; outline-offset: -1px; }
      .body--dark .aop-marks-offset-value:focus { outline-color: #90caf9; }
      [data-aop-site-subs] { visibility: hidden !important; pointer-events: none !important; }
      .aop-marks-line.aop-marks-current { background: rgba(25,118,210,.08); }
      .aop-marks-line.aop-marks-current .aop-marks-text { color: #1976d2; }
      .body--dark .aop-marks-line.aop-marks-current { background: rgba(144,202,249,.14); }
      .body--dark .aop-marks-line.aop-marks-current .aop-marks-text { color: #bbdefb; }
      [data-aop-marks-btn] { position: relative; }
      .q-btn:has(+ [data-aop-marks-btn]) { display: none !important; }
      [data-aop-marks-btn] .q-icon svg { width: 1em; height: 1em; }
      [data-aop-marks-btn]:not([data-count="0"])::after { content: attr(data-count); position: absolute; top: 2px; right: 0; min-width: 14px; height: 14px;
        padding: 0 3px; box-sizing: border-box; border-radius: 7px; background: #1976d2; color: #fff; font-size: 9px; line-height: 14px; text-align: center; pointer-events: none; }
      .aop-line-pin-host { position: relative; padding-right: 40px !important; }
      .aop-line-pin { position: absolute; top: 50%; right: 4px; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center;
        width: 32px; height: 32px; padding: 0; border: none; border-radius: 50%; background: none; color: #999; font-size: 18px; cursor: pointer; opacity: 1; }
      .aop-line-pin-host:hover .aop-line-pin, .aop-line-pin:focus-visible, .aop-line-pin[data-marked="true"] { opacity: 1; }
      .aop-line-pin[data-marked="true"] { color: #1976d2; }
      .body--dark .aop-line-pin[data-marked="true"] { color: #90caf9; }
      .aop-line-pin:hover { background: rgba(128,128,128,.15); }
      @media (max-width: 700px) {
        .aop-marks-layer { align-items: flex-end; }
        .aop-marks-sheet { width: 100%; max-height: 85vh; border-radius: 14px 14px 0 0; }
      }
      @media (hover: none), (pointer: coarse) {
        .aop-marks-jump { min-height: 44px; padding: 11px 8px; }
        .aop-marks-tool { width: 44px; height: 44px; }
        .aop-marks-tab { min-height: 44px; }
        .aop-marks-close { width: 44px; height: 44px; }
        .aop-marks-offset-step, .aop-marks-offset-value { min-height: 40px; height: 40px; }
        .aop-line-pin { width: 40px; height: 40px; }
        .aop-line-pin-host { padding-right: 46px !important; }
      }
`;
  Object.assign(MESSAGES["zh-CN"].featureNames, { "subtitle-marks": "字幕标记" });
  Object.assign(MESSAGES.en.featureNames, { "subtitle-marks": "Subtitle marks" });
  Object.assign(MESSAGES.ja.featureNames, { "subtitle-marks": "字幕マーク" });
  /*! ===== 字幕标记接入备份、多设备同步和数据管理页 =====
   * 备份格式版本不变（仍是 1）：多了可选的 data.marks，旧版本导入时会忽略它，旧备份没有它也能导入。
   * 同步：标记按条三方合并（同历史和进度）。远端是旧版本写的、没有 marks 时，当作远端没改过标记，
   * 用上次同步的基准代替，不会因为旧设备上传了一次就把本机的标记删掉。 */
  /*! 字幕标记从 1.4.0 测试版起参与同步，低于它的设备收不到标记。 */
  var MARKS_SYNC_VERSION = "1.4.0";
  (() => {
    const clean = backupFeature.clean;
    backupFeature.clean = function(data, options = {}) {
      const result = clean.call(this, data, options);
      if (data && typeof data === "object" && !Array.isArray(data) && data.marks !== void 0) {
        const { marks, skipped } = cleanMarks(data.marks, options);
        result.marks = marks;
        this.skipped += skipped;
      }
      return result;
    };
    const read = backupFeature.read;
    backupFeature.read = function() {
      const result = read.call(this);
      const { marks, skipped } = cleanMarks(marksStore.all(), { lenient: true });
      result.marks = marks;
      this.skipped += skipped;
      return result;
    };
    const merge = backupFeature.merge;
    backupFeature.merge = function(incoming, current = this.read()) {
      const localMarks = current.marks || {};
      const result = merge.call(this, incoming, current);
      result.marks = unionMarks(localMarks, incoming.marks || {});
      return result;
    };
    const apply = backupFeature.apply;
    backupFeature.apply = function(incoming) {
      const cleaned = this.clean(incoming);
      const before = storage.get(MARKS_KEY, void 0);
      const marks = cleaned.marks ? unionMarks(marksStore.all(), cleaned.marks) : null;
      apply.call(this, incoming);
      if (!marks) return;
      try {
        storage.set(MARKS_KEY, marks);
      } catch {
        try {
          if (before === void 0) storage.remove(MARKS_KEY);
          else storage.set(MARKS_KEY, before);
        } catch {
        }
        throw new Error(tr("storageFailed"));
      }
      marksStore.changed();
    };
    SYNC_DATA_KEYS.add(MARKS_KEY);
    const core = syncCore;
    syncCore = (data) => ({ ...core(data), marks: data.marks || {} });
    const mergeCore = mergeSyncData;
    mergeSyncData = function(base, local, remote, options) {
      const merged = mergeCore(base, local, remote, options);
      const localMarks = local.marks || {};
      if (!base) merged.marks = unionMarks(localMarks, remote.marks || {});
      else {
        const baseMarks = base.marks && typeof base.marks === "object" ? base.marks : {};
        const remoteMarks = remote.marks === void 0 ? baseMarks : remote.marks;
        merged.marks = pruneMarks(mergeStamped(baseMarks, localMarks, remoteMarks));
      }
      return merged;
    };
    const applyLocal = syncFeature.applyLocal;
    syncFeature.applyLocal = function(next) {
      applyLocal.call(this, next);
      if (!next.marks || stableJson(next.marks) === stableJson(marksStore.all())) return;
      this.applying = true;
      try {
        storage.set(MARKS_KEY, next.marks);
      } finally {
        this.applying = false;
      }
      marksStore.changed();
    };
    /*! 这台设备以前已经带着标记同步过（基准里有 marks），远端却是旧版本写的：提醒一次那台设备收不到标记。 */
    const checkRemoteVersion = syncFeature.checkRemoteVersion;
    syncFeature.checkRemoteVersion = function(read2) {
      checkRemoteVersion.call(this, read2);
      if (!read2 || !versionBefore(read2.scriptVersion, MARKS_SYNC_VERSION) || !marksStore.count()) return;
      const base = storage.get(SYNC_BASE_KEY, null);
      if (!base || !base.data || base.data.marks === void 0) return;
      const key = `marks:${read2.scriptVersion || "?"}`;
      if (this.oldDeviceNotified.has(key)) return;
      this.oldDeviceNotified.add(key);
      this.say(tr("marksOldDevice", read2.scriptVersion || "?"));
    };
    /*! 数据管理页：在“清除全部数据”上面加“清除全部字幕标记”。 */
    const render = dataManagementFeature.renderInto;
    dataManagementFeature.renderInto = function(container) {
      render.call(this, container);
      const section = container.querySelector("[data-aop-data]");
      if (!section) return;
      const row = (hint, actions) => el("div", { class: "aop-data-row" }, [
        el("p", { class: "aop-data-hint" }, hint),
        el("div", { class: "aop-data-actions" }, actions)
      ]);
      const count = marksStore.count();
      const clearMarks = el("button", { type: "button", class: "aop-btn aop-data-button", "data-aop-marks-clear": "", onclick: async () => {
        const n = marksStore.count();
        if (!n) return;
        if (!await uiConfirm(tr("marksClearConfirm", n), { ok: tr("marksClear"), danger: true })) return;
        marksStore.clearAll();
        this.renderInto(container);
      } }, tr("marksClear"));
      if (!count) clearMarks.disabled = true;
      const last = section.lastElementChild;
      section.insertBefore(row(tr("marksClearHint", count), clearMarks), last);
    };
  })();
  /*! 桌面字幕（网站的画中画）更紧凑、字用蓝色。
   * 网站的做法（PiPSubtitle 组件）：页面里藏着一张画布，字幕用粗体画在画布上，画布做成视频流，
   * 再用浏览器的网页小窗（Document Picture-in-Picture，默认 480×120）把这个视频放进去；小窗变大小时画布跟着变。
   * 所以字是画出来的像素，样式表改不了颜色。这里做两件事：
   * 1. 接管网站打开小窗的那一步，宽度照旧，高度压到 PIP_LYRIC_HEIGHT（够一两行字）；
   * 2. 只改这张画布写字的颜色，换成脚本字幕条的那款蓝色（网站主题色，深色模式用浅蓝），背景和字体照网站画。
   * 浏览器不支持网页小窗或找不到这张画布时什么都不动，网站原样。 */
  var PIP_LYRIC_HEIGHT = 64;
  var pipLyricsFeature = {
    name: "pip-lyrics",
    init() {
      const dpip = pageWindow.documentPictureInPicture;
      if (!dpip || typeof dpip.requestWindow !== "function" || dpip.requestWindow.aopCompact) return;
      const requestWindow = dpip.requestWindow;
      const self = this;
      const patched = function(options, ...rest) {
        let next = options;
        try {
          next = Object.assign({}, options || {});
          const asked = Number(next.height) || 0;
          next.height = asked ? Math.min(asked, PIP_LYRIC_HEIGHT) : PIP_LYRIC_HEIGHT;
        } catch (err) {
          next = options;
        }
        try {
          self.adopt();
        } catch (err) {
          console.error(LOG_PREFIX, "桌面字幕", err);
        }
        return requestWindow.call(this, next, ...rest);
      };
      patched.aopCompact = true;
      try {
        dpip.requestWindow = patched;
      } catch (err) {
        console.error(LOG_PREFIX, "桌面字幕", err);
      }
    },
    /*! 网站的桌面字幕组件：容器 #pip-subtitle-container 上挂着组件实例，画布在容器里。 */
    component() {
      const doc = pageWindow.document;
      const container = doc.getElementById("pip-subtitle-container");
      let node = container;
      for (let depth = 0; node && depth < 4; node = node.parentElement, depth += 1) {
        const vm = node.__vue__;
        if (vm && vm.$options && vm.$options.name === "PiPSubtitle") return vm;
      }
      return container && container.__vue__ ? container.__vue__ : null;
    },
    canvas() {
      const doc = pageWindow.document;
      return doc.querySelector("#pip-subtitle-container canvas") || doc.querySelector("canvas#canvas");
    },
    color() {
      const doc = pageWindow.document;
      const dark = Boolean(doc.body && doc.body.classList.contains("body--dark"));
      const primary = pageWindow.getComputedStyle(doc.documentElement).getPropertyValue("--q-color-primary").trim();
      return dark ? "#90caf9" : primary || "#1976d2";
    },
    /*! 只改这张画布写字的颜色：每次网站写字时临时换成蓝色，写完换回去，背景照网站画。深色模式每次写字时重新判断。
     * 改完让网站按当前这句重画一次，小窗里马上就是蓝字。 */
    adopt() {
      const canvas = this.canvas();
      if (!canvas || typeof canvas.getContext !== "function") return false;
      const ctx = canvas.getContext("2d");
      const proto = pageWindow.CanvasRenderingContext2D && pageWindow.CanvasRenderingContext2D.prototype;
      if (!ctx || !proto || typeof proto.fillText !== "function") return false;
      if (!ctx.aopBlue) {
        ctx.aopBlue = true;
        const self = this;
        ctx.fillText = function(...args) {
          const previous = this.fillStyle;
          this.fillStyle = self.color();
          try {
            return proto.fillText.apply(this, args);
          } finally {
            this.fillStyle = previous;
          }
        };
      }
      this.redraw();
      return true;
    },
    redraw() {
      const vm = this.component();
      if (!vm || typeof vm.setSubtitle !== "function") return;
      const state = vm.$store && vm.$store.state && vm.$store.state.AudioPlayer;
      const line = state && typeof state.currentLyric === "string" ? state.currentLyric : "";
      try {
        vm.setSubtitle(line);
      } catch (err) {
        console.error(LOG_PREFIX, "桌面字幕", err);
      }
    }
  };
  /*! 手机屏幕适配样式（窄屏布局与触屏加大点按区域），只在小屏或触屏设备上生效。 */
  var mobileLayoutFeature = {
    name: "mobile-layout",
    init() {
      GM_addStyle("\n/* ============ 窄屏布局（≤700px） ============ */\n@media (max-width: 700px) {\n  /* 脚本页面整体：更窄的边距，底部给播放器和手势条留空间 */\n  html[data-asmr-one-plus-version] .aop-page {\n    padding: 12px 12px calc(140px + env(safe-area-inset-bottom, 0px));\n  }\n  html[data-asmr-one-plus-version] .aop-head {\n    flex-wrap: wrap;\n    align-items: center;\n    row-gap: 4px;\n    margin-bottom: 12px;\n  }\n  html[data-asmr-one-plus-version] .aop-head h1 { font-size: 20px; line-height: 28px; }\n  html[data-asmr-one-plus-version] .aop-date-group { margin: 16px 4px 6px; }\n\n  /* ---- 播放历史：封面 + 信息两列，按钮放在信息下方靠右，卡片更矮，一屏能看到更多条 ---- */\n  html[data-asmr-one-plus-version] .aop-row {\n    display: grid;\n    grid-template-columns: 80px minmax(0, 1fr);\n    gap: 10px 12px;\n    padding: 12px;\n  }\n  html[data-asmr-one-plus-version] .aop-cover { width: 80px; height: 60px; }\n  html[data-asmr-one-plus-version] .aop-info { gap: 3px; }\n  html[data-asmr-one-plus-version] .aop-title {\n    white-space: normal;\n    display: -webkit-box;\n    -webkit-box-orient: vertical;\n    -webkit-line-clamp: 2;\n    line-clamp: 2;\n    overflow: hidden;\n    font-size: 14px;\n    line-height: 1.4;\n    overflow-wrap: anywhere;\n  }\n  html[data-asmr-one-plus-version] .aop-sub { font-size: 12px; }\n  html[data-asmr-one-plus-version] .aop-row .aop-progress { gap: 8px; }\n  html[data-asmr-one-plus-version] .aop-row .aop-bar { flex: 1 1 auto; min-width: 40px; }\n  html[data-asmr-one-plus-version] .aop-row .aop-time { flex: none; }\n  html[data-asmr-one-plus-version] .aop-row .aop-cover { grid-row: 1 / span 2; align-self: start; }\n  html[data-asmr-one-plus-version] .aop-actions {\n    grid-column: 2;\n    width: auto;\n    justify-content: flex-end;\n    gap: 8px;\n  }\n  html[data-asmr-one-plus-version] .aop-actions .aop-resume, html[data-asmr-one-plus-version] .aop-actions .aop-flat { flex: none; }\n\n  /* 原脚本的备用浮层（网站路由不可用时才出现）：改成底部抽屉 */\n  html[data-asmr-one-plus-version] .aop-panel {\n    top: auto;\n    bottom: 0;\n    left: 0;\n    right: 0;\n    transform: none;\n    width: auto;\n    max-width: none;\n    max-height: 85vh;\n    border-radius: 12px 12px 0 0;\n    padding-bottom: calc(24px + env(safe-area-inset-bottom, 0px));\n  }\n\n  /* ---- 我的关注 ---- */\n  /* 标签页不换行，放不下时可以左右滑动，不撑破页面 */\n  html[data-asmr-one-plus-version] .aop-tabs {\n    flex-wrap: nowrap;\n    overflow-x: auto;\n    overflow-y: hidden;\n    scrollbar-width: none;\n    gap: 0;\n    margin-bottom: 12px;\n  }\n  html[data-asmr-one-plus-version] .aop-tabs::-webkit-scrollbar { display: none; }\n  html[data-asmr-one-plus-version] .aop-tab { flex: 0 0 auto; padding: 10px 12px; margin-bottom: 0; white-space: nowrap; }\n  html[data-asmr-one-plus-version] .aop-refresh { flex: none; }\n\n  html[data-asmr-one-plus-version] .aop-group { padding: 10px 10px 12px; margin-bottom: 14px; }\n  /* 分组标题行：分组名和工具按钮放不下时，按钮换到下一行靠右 */\n  html[data-asmr-one-plus-version] .aop-group-head { flex-wrap: wrap; row-gap: 6px; }\n  html[data-asmr-one-plus-version] .aop-group-name { min-width: 0; overflow-wrap: anywhere; }\n  html[data-asmr-one-plus-version] .aop-group-tools {\n    flex-wrap: wrap;\n    justify-content: flex-end;\n    gap: 4px;\n    max-width: 100%;\n  }\n\n  /* 关注项：长名字截断，不让单个关注项超出屏幕 */\n  html[data-asmr-one-plus-version] .aop-chips { gap: 8px; }\n  html[data-asmr-one-plus-version] .aop-chip { max-width: 100%; min-width: 0; box-sizing: border-box; }\n  html[data-asmr-one-plus-version] .aop-chip-name {\n    min-width: 0;\n    overflow: hidden;\n    text-overflow: ellipsis;\n    white-space: nowrap;\n  }\n\n  /* ---- 单人出演按钮所在的工具栏：放不下时换行 ---- */\n  html[data-asmr-one-plus-version] .row.aop-solo-toolbar { flex-wrap: wrap; }\n  html[data-asmr-one-plus-version] .aop-solo-works { padding: 0 10px; }\n\n  /* ---- 数据管理：按钮铺满一行，备份菜单改为在按钮下方展开，不会被屏幕边缘裁掉 ---- */\n  html[data-asmr-one-plus-version] .aop-data-actions { width: 100%; flex-direction: column; align-items: stretch; }\n  html[data-asmr-one-plus-version] .aop-data-actions > * { width: 100%; }\n  html[data-asmr-one-plus-version] .aop-data-actions .aop-data-button { width: 100%; }\n  html[data-asmr-one-plus-version] .aop-data-actions .aop-backup-menu {\n    position: static;\n    width: auto;\n    max-width: none;\n    margin-top: 6px;\n    box-shadow: none;\n    border: 1px solid rgba(128, 128, 128, .3);\n  }\n}\n\n/* ============ 作品页音轨进度提示（≤600px） ============ */\n/* 原脚本在窄屏只隐藏进度条，“上次 xx:xx”和“清除进度”仍挤在标题右边。\n   这里改成在音轨标题下方单独一行，标题保持完整宽度，进度条也重新显示。\n   需要浏览器支持 :has()（Firefox 121 及以上）；不支持时保持原脚本的样子。 */\n@supports selector(:has(*)) {\n  @media (max-width: 600px) {\n    html[data-asmr-one-plus-version] #work-tree .q-item:has(> .aop-track-hint) { flex-wrap: wrap; }\n    html[data-asmr-one-plus-version] #work-tree .q-item > .aop-track-hint {\n      flex: 1 0 100%;\n      box-sizing: border-box;\n      margin: 2px 0 0;\n      padding-left: 56px;\n      gap: 10px;\n    }\n    html[data-asmr-one-plus-version] #work-tree .q-item > .aop-track-hint .aop-bar {\n      display: block;\n      flex: 1 1 auto;\n      width: auto;\n      max-width: 180px;\n    }\n    html[data-asmr-one-plus-version] #work-tree .q-item > .aop-track-hint .aop-track-clear { margin-left: auto; }\n  }\n}\n\n/* ============ 触屏：加大点击区域 ============ */\n@media (hover: none), (pointer: coarse) {\n  /* 通用按钮（继续播放、删除、清空历史、关闭等） */\n  html[data-asmr-one-plus-version] .aop-btn {\n    min-height: 40px;\n    padding: 8px 16px;\n    font-size: 14px;\n    -webkit-tap-highlight-color: transparent;\n  }\n  /* 原来的“删除”“清空历史”是无边框灰字，手机上不像按钮，加一圈细边框 */\n  html[data-asmr-one-plus-version] .aop-head .aop-btn.aop-flat,\n  html[data-asmr-one-plus-version] .aop-actions .aop-btn.aop-flat {\n    border: 1px solid rgba(128, 128, 128, .4);\n  }\n  html[data-asmr-one-plus-version] .aop-backup-menu .aop-btn { min-height: 44px; border: none; }\n  /* 历史卡片里的按钮稍矮一些，仍然好点 */\n  html[data-asmr-one-plus-version] .aop-row .aop-actions .aop-btn { min-height: 36px; padding: 6px 16px; }\n  html[data-asmr-one-plus-version] .aop-data-actions .aop-data-button { min-height: 44px; }\n\n  /* 触屏没有悬停，去掉点按后残留的悬停底色 */\n  html[data-asmr-one-plus-version] .aop-row:hover { background: none; }\n\n  /* 关注页标签、刷新、分组工具 */\n  html[data-asmr-one-plus-version] .aop-tab { min-height: 44px; }\n  html[data-asmr-one-plus-version] .aop-refresh {\n    display: inline-flex;\n    align-items: center;\n    justify-content: center;\n    min-width: 44px;\n    min-height: 44px;\n    padding: 0;\n    font-size: 18px;\n  }\n  html[data-asmr-one-plus-version] .aop-group-tools button {\n    min-height: 36px;\n    padding: 6px 10px;\n    font-size: 14px;\n    border-radius: 4px;\n  }\n  html[data-asmr-one-plus-version] .aop-add-group {\n    min-height: 44px;\n    padding: 8px 12px;\n    font-size: 14px;\n  }\n\n  /* 关注项：名字、移动分组、取消关注都放大到手指能点准 */\n  html[data-asmr-one-plus-version] .aop-chip { min-height: 40px; gap: 2px; padding: 0 2px 0 12px; }\n  html[data-asmr-one-plus-version] .aop-chip-name { padding: 10px 4px 10px 0; }\n  html[data-asmr-one-plus-version] .aop-chip-move {\n    width: 32px;\n    min-width: 32px;\n    max-width: 32px;\n    flex: 0 0 32px;\n    height: 36px;\n    opacity: 1;\n  }\n  html[data-asmr-one-plus-version] .aop-chip-x {\n    display: inline-flex;\n    align-items: center;\n    justify-content: center;\n    min-width: 36px;\n    min-height: 36px;\n    padding: 0;\n    border-radius: 50%;\n    font-size: 20px;\n  }\n\n  /* 作品页音轨的“清除进度”按钮 */\n  html[data-asmr-one-plus-version] .aop-track-clear { min-height: 36px; padding: 6px 12px; }\n\n  /* 单人出演开关 */\n  html[data-asmr-one-plus-version] .aop-solo-works { min-height: 40px; }\n\n  /* 星标：\n     - 声优/标签/社团目录里的星标放大，用负外边距避免把列表行撑高；\n     - 作品页标签角上的星标稍微放大并往外移，少挡标签文字，\n       再用一圈透明区域扩大可点范围。 */\n  html[data-asmr-one-plus-version] .aop-star.aop-directory-star {\n    width: 32px;\n    height: 32px;\n    margin: -6px 0 -6px 4px;\n    font-size: 20px;\n  }\n  html[data-asmr-one-plus-version] .aop-star.aop-floating-star {\n    width: 22px;\n    height: 22px;\n    font-size: 16px;\n  }\n  html[data-asmr-one-plus-version] .aop-star.aop-floating-star::after {\n    content: \"\";\n    position: absolute;\n    inset: -6px;\n    border-radius: 50%;\n  }\n}");
    }
  };
  /*! 2.0.0 界面统一样式：最后加载，统一按钮、菜单、卡片、提示条的尺寸、圆角、阴影、配色和深色模式，跟网站的 Quasar 组件对齐。
   * 选择器都带 html[data-asmr-one-plus-version] body 前缀，确保盖过各功能自带的旧样式；颜色都走 --aop-* 变量，深色模式只换变量。 */
  var POLISH_CSS = `
html[data-asmr-one-plus-version] body {
  --aop-primary: var(--q-color-primary, #1976d2);
  --aop-on-primary: #fff;
  --aop-link: #1976d2;
  --aop-text: rgba(0, 0, 0, .87);
  --aop-text-2: rgba(0, 0, 0, .6);
  --aop-text-3: rgba(0, 0, 0, .42);
  --aop-divider: rgba(0, 0, 0, .12);
  --aop-outline: rgba(0, 0, 0, .23);
  --aop-surface: #fff;
  --aop-raised: #fff;
  --aop-tonal: rgba(0, 0, 0, .06);
  --aop-tonal-hover: rgba(0, 0, 0, .1);
  --aop-hover: rgba(0, 0, 0, .04);
  --aop-tint: rgba(25, 118, 210, .08);
  --aop-tint-strong: rgba(25, 118, 210, .14);
  --aop-danger: #c10015;
  --aop-danger-tint: rgba(193, 0, 21, .08);
  --aop-success: #2e7d32;
  --aop-inverse: #323232;
  --aop-on-inverse: rgba(255, 255, 255, .92);
  --aop-inverse-action: #90caf9;
  --aop-inverse-hover: rgba(255, 255, 255, .1);
  --aop-radius: 4px;
  --aop-radius-lg: 8px;
  --aop-shadow-1: 0 1px 3px rgba(0, 0, 0, .2), 0 1px 1px rgba(0, 0, 0, .14), 0 2px 1px -1px rgba(0, 0, 0, .12);
  --aop-shadow-2: 0 1px 5px rgba(0, 0, 0, .2), 0 2px 2px rgba(0, 0, 0, .14), 0 3px 1px -2px rgba(0, 0, 0, .12);
  --aop-shadow-menu: 0 5px 5px -3px rgba(0, 0, 0, .2), 0 8px 10px 1px rgba(0, 0, 0, .14), 0 3px 14px 2px rgba(0, 0, 0, .12);
  --aop-shadow-snack: 0 3px 5px -1px rgba(0, 0, 0, .2), 0 6px 10px rgba(0, 0, 0, .14), 0 1px 18px rgba(0, 0, 0, .12);
  --aop-shadow-dialog: 0 11px 15px -7px rgba(0, 0, 0, .2), 0 24px 38px 3px rgba(0, 0, 0, .14), 0 9px 46px 8px rgba(0, 0, 0, .12);
}
html[data-asmr-one-plus-version] body.body--dark {
  --aop-link: #90caf9;
  --aop-text: rgba(255, 255, 255, .87);
  --aop-text-2: rgba(255, 255, 255, .62);
  --aop-text-3: rgba(255, 255, 255, .45);
  --aop-divider: rgba(255, 255, 255, .12);
  --aop-outline: rgba(255, 255, 255, .28);
  --aop-surface: #1d1d1d;
  --aop-raised: #2a2a2a;
  --aop-tonal: rgba(255, 255, 255, .08);
  --aop-tonal-hover: rgba(255, 255, 255, .13);
  --aop-hover: rgba(255, 255, 255, .05);
  --aop-tint: rgba(144, 202, 249, .1);
  --aop-tint-strong: rgba(144, 202, 249, .16);
  --aop-danger: #ff8a80;
  --aop-danger-tint: rgba(255, 138, 128, .12);
  --aop-success: #81c784;
  --aop-inverse: #e8e8e8;
  --aop-on-inverse: rgba(0, 0, 0, .87);
  --aop-inverse-action: #1565c0;
  --aop-inverse-hover: rgba(0, 0, 0, .07);
}

/* ---------- 按钮：和网站 Quasar 按钮同款的尺寸、圆角、字重和按下效果 ---------- */
html[data-asmr-one-plus-version] body .aop-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; position: relative; overflow: hidden;
  box-sizing: border-box; min-height: 36px; padding: 0 16px; border: 0; border-radius: var(--aop-radius);
  background: var(--aop-primary); color: var(--aop-on-primary); box-shadow: none;
  font: inherit; font-size: 14px; font-weight: 500; line-height: 20px; letter-spacing: .01em; text-align: center;
  white-space: nowrap; text-decoration: none; cursor: pointer; user-select: none; -webkit-tap-highlight-color: transparent;
  transition: color .15s, box-shadow .15s, background-color .15s;
}
html[data-asmr-one-plus-version] body .aop-btn::before, html[data-asmr-one-plus-version] body .aop-chip-move::before, html[data-asmr-one-plus-version] body .aop-chip-x::before, html[data-asmr-one-plus-version] body .aop-group-tools button::before, html[data-asmr-one-plus-version] body .aop-add-group::before,
html[data-asmr-one-plus-version] body .aop-refresh::before, html[data-asmr-one-plus-version] body .aop-tab::before, html[data-asmr-one-plus-version] body .aop-continue-hide::before, html[data-asmr-one-plus-version] body .aop-track-clear::before,
html[data-asmr-one-plus-version] body .aop-solo-works::before, html[data-asmr-one-plus-version] body .aop-marks-tool::before, html[data-asmr-one-plus-version] body .aop-marks-close::before, html[data-asmr-one-plus-version] body .aop-marks-tab::before, html[data-asmr-one-plus-version] body .aop-line-pin::before, html[data-asmr-one-plus-version] body .aop-menu-item::before {
  content: ""; position: absolute; inset: 0; border-radius: inherit; background: currentColor; opacity: 0;
  pointer-events: none; transition: opacity .15s;
}
@media (hover: hover) {
  html[data-asmr-one-plus-version] body .aop-btn:hover::before, html[data-asmr-one-plus-version] body .aop-chip-move:hover::before, html[data-asmr-one-plus-version] body .aop-chip-x:hover::before, html[data-asmr-one-plus-version] body .aop-group-tools button:hover::before,
  html[data-asmr-one-plus-version] body .aop-add-group:hover::before, html[data-asmr-one-plus-version] body .aop-refresh:hover::before, html[data-asmr-one-plus-version] body .aop-tab:hover::before,
  html[data-asmr-one-plus-version] body .aop-continue-hide:hover::before, html[data-asmr-one-plus-version] body .aop-track-clear:hover::before, html[data-asmr-one-plus-version] body .aop-solo-works:hover::before, html[data-asmr-one-plus-version] body .aop-marks-tool:hover::before,
  html[data-asmr-one-plus-version] body .aop-marks-close:hover::before, html[data-asmr-one-plus-version] body .aop-marks-tab:hover::before, html[data-asmr-one-plus-version] body .aop-line-pin:hover::before, html[data-asmr-one-plus-version] body .aop-menu-item:hover::before { opacity: .08; }
}
html[data-asmr-one-plus-version] body .aop-btn:active::before, html[data-asmr-one-plus-version] body .aop-chip-move:active::before, html[data-asmr-one-plus-version] body .aop-chip-x:active::before, html[data-asmr-one-plus-version] body .aop-group-tools button:active::before,
html[data-asmr-one-plus-version] body .aop-add-group:active::before, html[data-asmr-one-plus-version] body .aop-refresh:active::before, html[data-asmr-one-plus-version] body .aop-tab:active::before,
html[data-asmr-one-plus-version] body .aop-continue-hide:active::before, html[data-asmr-one-plus-version] body .aop-track-clear:active::before, html[data-asmr-one-plus-version] body .aop-solo-works:active::before, html[data-asmr-one-plus-version] body .aop-marks-tool:active::before,
html[data-asmr-one-plus-version] body .aop-marks-close:active::before, html[data-asmr-one-plus-version] body .aop-marks-tab:active::before, html[data-asmr-one-plus-version] body .aop-line-pin:active::before, html[data-asmr-one-plus-version] body .aop-menu-item:active::before { opacity: .16; }
html[data-asmr-one-plus-version] body .aop-btn:focus-visible, html[data-asmr-one-plus-version] body .aop-chip-move:focus-visible, html[data-asmr-one-plus-version] body .aop-chip-x:focus-visible, html[data-asmr-one-plus-version] body .aop-group-tools button:focus-visible,
html[data-asmr-one-plus-version] body .aop-add-group:focus-visible, html[data-asmr-one-plus-version] body .aop-refresh:focus-visible, html[data-asmr-one-plus-version] body .aop-tab:focus-visible,
html[data-asmr-one-plus-version] body .aop-continue-hide:focus-visible, html[data-asmr-one-plus-version] body .aop-track-clear:focus-visible, html[data-asmr-one-plus-version] body .aop-solo-works:focus-visible, html[data-asmr-one-plus-version] body .aop-marks-tool:focus-visible,
html[data-asmr-one-plus-version] body .aop-marks-close:focus-visible, html[data-asmr-one-plus-version] body .aop-marks-tab:focus-visible, html[data-asmr-one-plus-version] body .aop-line-pin:focus-visible,
html[data-asmr-one-plus-version] body .aop-btn:disabled, html[data-asmr-one-plus-version] body .aop-btn[disabled], html[data-asmr-one-plus-version] body .aop-btn[aria-disabled="true"] { opacity: .45; cursor: default; }
html[data-asmr-one-plus-version] body .aop-btn:disabled::before, html[data-asmr-one-plus-version] body .aop-btn[disabled]::before { display: none; }
/* 次要按钮（删除、清空历史、更多…）：描边、灰字，不再是一行看不出能点的灰字 */
html[data-asmr-one-plus-version] body .aop-btn.aop-flat { background: transparent; color: var(--aop-text-2); box-shadow: inset 0 0 0 1px var(--aop-outline); }
html[data-asmr-one-plus-version] body .aop-btn.aop-flat:hover { color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-history-more { display: flex; margin: 16px auto 0; }

/* ---------- 页面骨架 ---------- */
html[data-asmr-one-plus-version] body .aop-page { color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-head { align-items: center; gap: 12px; margin-bottom: 20px; min-height: 40px; }
html[data-asmr-one-plus-version] body .aop-head h1 { font-size: 24px; line-height: 32px; font-weight: 400; letter-spacing: 0; }
html[data-asmr-one-plus-version] body .aop-head .aop-count { color: var(--aop-text-2); font-size: 14px; }
html[data-asmr-one-plus-version] body .aop-date-group { margin: 24px 4px 8px; color: var(--aop-text-2); font-size: 12px; font-weight: 500; letter-spacing: .03em; }
html[data-asmr-one-plus-version] body .aop-date-group:first-of-type { margin-top: 4px; }
html[data-asmr-one-plus-version] body .aop-card { background: var(--aop-surface); color: var(--aop-text); border-radius: var(--aop-radius); box-shadow: var(--aop-shadow-2); }
html[data-asmr-one-plus-version] body .aop-empty { color: var(--aop-text-2); font-size: 14px; }
html[data-asmr-one-plus-version] body .aop-panel { background: var(--aop-raised); color: var(--aop-text); border-radius: var(--aop-radius); box-shadow: var(--aop-shadow-menu); }

/* ---------- 播放历史 ---------- */
html[data-asmr-one-plus-version] body .aop-row { align-items: center; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--aop-divider); transition: background-color .15s; }
html[data-asmr-one-plus-version] body .aop-row:last-child { border-bottom: 0; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-row:hover { background: var(--aop-hover); } }
html[data-asmr-one-plus-version] body .aop-cover { border-radius: var(--aop-radius); background: var(--aop-tonal); }
html[data-asmr-one-plus-version] body .aop-info { gap: 3px; }
html[data-asmr-one-plus-version] body .aop-title { font-size: 15px; line-height: 22px; font-weight: 500; color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-title:hover { color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-sub { color: var(--aop-text-2); font-size: 13px; line-height: 20px; }
html[data-asmr-one-plus-version] body .aop-progress { gap: 12px; margin-top: 2px; color: var(--aop-text-2); font-size: 12px; font-variant-numeric: tabular-nums; }
html[data-asmr-one-plus-version] body .aop-bar { height: 4px; border-radius: 2px; background: var(--aop-tonal-hover); }
html[data-asmr-one-plus-version] body .aop-fill { background: var(--aop-primary); border-radius: 2px; }
html[data-asmr-one-plus-version] body .aop-actions { gap: 8px; }

/* ---------- 我的关注：标签页 ---------- */
html[data-asmr-one-plus-version] body .aop-tabs { align-items: center; gap: 0; margin-bottom: 20px; border-bottom: 1px solid var(--aop-divider); }
html[data-asmr-one-plus-version] body .aop-tab {
  position: relative; display: inline-flex; align-items: center; gap: 6px; min-height: 48px; padding: 0 16px; margin: 0;
  border: 0; border-radius: 0; background: none; color: var(--aop-text-2); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer;
}
html[data-asmr-one-plus-version] body .aop-tab::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; border-radius: 2px 2px 0 0; background: currentColor; transform: scaleX(0); transition: transform .2s; }
html[data-asmr-one-plus-version] body .aop-tab.aop-on { color: var(--aop-link); font-weight: 500; border: 0; }
html[data-asmr-one-plus-version] body .aop-tab.aop-on::after { transform: none; }
html[data-asmr-one-plus-version] body .aop-refresh {
  position: relative; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0;
  border: 0; border-radius: 50%; background: none; color: var(--aop-text-2); font-size: 18px; line-height: 1; overflow: hidden;
}
html[data-asmr-one-plus-version] body .aop-refresh:hover { color: var(--aop-text); background: none; }
html[data-asmr-one-plus-version] body .aop-count-error { color: var(--aop-danger); }

/* ---------- 我的关注：分组卡片 ---------- */
html[data-asmr-one-plus-version] body .aop-group { margin-bottom: 16px; padding: 12px 16px 16px; border: 1px solid var(--aop-divider); border-radius: var(--aop-radius-lg); background: var(--aop-surface); }
html[data-asmr-one-plus-version] body .aop-group-head { gap: 8px; min-height: 36px; margin-bottom: 8px; }
html[data-asmr-one-plus-version] body .aop-group-name { font-size: 15px; line-height: 22px; font-weight: 500; color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-group-count { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 10px; background: var(--aop-tonal); color: var(--aop-text-2); font-size: 12px; font-variant-numeric: tabular-nums; }
html[data-asmr-one-plus-version] body .aop-group-tools { gap: 2px; }
html[data-asmr-one-plus-version] body .aop-group-tools button, html[data-asmr-one-plus-version] body .aop-add-group {
  position: relative; display: inline-flex; align-items: center; gap: 4px; min-height: 32px; padding: 0 10px; border: 0; border-radius: var(--aop-radius);
  background: none; color: var(--aop-text-2); font: inherit; font-size: 13px; font-weight: 500; overflow: hidden; cursor: pointer;
}
html[data-asmr-one-plus-version] body .aop-group-tools button:hover { color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-add-group { min-height: 36px; padding: 0 12px; margin-left: -4px; color: var(--aop-link); font-size: 14px; }
html[data-asmr-one-plus-version] body .aop-add-group:hover { color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-group-empty { color: var(--aop-text-3); font-size: 13px; padding: 6px 0; }

/* ---------- 我的关注：关注项（和网站 q-chip 一样的填充小胶囊） ---------- */
html[data-asmr-one-plus-version] body .aop-chips { gap: 8px; }
html[data-asmr-one-plus-version] body .aop-chip {
  gap: 6px; min-height: 32px; box-sizing: border-box; padding: 0 4px 0 12px; border-radius: 16px;
  background: var(--aop-tonal); color: var(--aop-text); box-shadow: none; font-size: 14px; line-height: 20px; transition: background-color .15s;
}
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-chip:hover { background: var(--aop-tonal-hover); } }
html[data-asmr-one-plus-version] body .aop-chip-name { cursor: pointer; border-radius: 2px; }
html[data-asmr-one-plus-version] body .aop-chip-name:hover { color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-work-count { color: var(--aop-text-2); font-size: 12px; font-variant-numeric: tabular-nums; }
html[data-asmr-one-plus-version] body .aop-chip .aop-chip-move, html[data-asmr-one-plus-version] body .aop-chip-x {
  position: relative; display: inline-flex; align-items: center; justify-content: center; flex: 0 0 24px;
  width: 24px; min-width: 24px; max-width: none; height: 24px; padding: 0; margin: 0; border: 0; border-radius: 50%;
  background: none; box-shadow: none; color: var(--aop-text-3); text-shadow: none; opacity: 1; overflow: hidden; cursor: pointer;
  font-size: 18px; line-height: 1; transition: color .15s;
}
html[data-asmr-one-plus-version] body .aop-chip .aop-chip-move:hover, html[data-asmr-one-plus-version] body .aop-chip .aop-chip-move[aria-expanded="true"] { color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-chip .aop-chip-move[aria-expanded="true"]::before { opacity: .1; }
html[data-asmr-one-plus-version] body .aop-chip-move .aop-mark-icon { font-size: 18px; transition: transform .15s; }
html[data-asmr-one-plus-version] body .aop-chip-move[aria-expanded="true"] .aop-mark-icon { transform: rotate(180deg); }
html[data-asmr-one-plus-version] body .aop-chip-x { font-size: 16px; }
html[data-asmr-one-plus-version] body .aop-chip-x:hover { color: var(--aop-danger); }

/* ---------- 弹出菜单（移到分组、备份） ---------- */
html[data-asmr-one-plus-version] body .aop-menu {
  position: fixed; z-index: 9000; box-sizing: border-box; min-width: 184px; max-width: min(320px, calc(100vw - 16px));
  max-height: min(360px, calc(100vh - 16px)); overflow-y: auto; overscroll-behavior: contain; padding: 6px 0;
  background: var(--aop-raised); color: var(--aop-text); border-radius: var(--aop-radius); box-shadow: var(--aop-shadow-menu);
  outline: none; transform-origin: top left; animation: aop-menu-in .12s ease-out;
}
html[data-asmr-one-plus-version] body .aop-menu.aop-menu-up { transform-origin: bottom left; }
@keyframes aop-menu-in { from { opacity: 0; transform: scale(.95); } }
html[data-asmr-one-plus-version] body .aop-menu-title { padding: 8px 16px 6px; color: var(--aop-text-2); font-size: 12px; font-weight: 500; letter-spacing: .02em; }
html[data-asmr-one-plus-version] body .aop-menu-item {
  position: relative; display: flex; align-items: center; gap: 16px; box-sizing: border-box; width: 100%; min-height: 40px; padding: 0 16px;
  border: 0; background: none; color: inherit; font: inherit; font-size: 14px; text-align: left; cursor: pointer; outline: none;
}
html[data-asmr-one-plus-version] body .aop-menu-item:focus-visible::before { opacity: .1; }
html[data-asmr-one-plus-version] body .aop-menu-item[aria-checked="true"] { color: var(--aop-link); font-weight: 500; }
html[data-asmr-one-plus-version] body .aop-menu-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
html[data-asmr-one-plus-version] body .aop-menu-item .aop-mark-icon { font-size: 18px; }
/*! 我的关注：组头只有组名、数量和 ⋮；关注项可拖动、右键/长按出菜单，悬停时才露出 ×。 */
html[data-asmr-one-plus-version] body .aop-group-head { margin-bottom: 10px; }
html[data-asmr-one-plus-version] body .aop-group-name.aop-renamable { cursor: text; border-radius: 4px; padding: 0 4px; margin: 0 -4px; outline: none; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-group-name.aop-renamable:hover { background: var(--aop-hover); } }
html[data-asmr-one-plus-version] body .aop-group-name.aop-renamable:focus-visible { box-shadow: 0 0 0 2px var(--aop-tint-strong); }
html[data-asmr-one-plus-version] body .aop-group-name.aop-editing { padding: 0; margin: 0; background: none; }
html[data-asmr-one-plus-version] body .aop-group-name-input { font: inherit; font-size: 15px; font-weight: 500; color: var(--aop-text); width: 11em; max-width: 60vw; height: 30px; padding: 0 8px; margin-left: -9px;
  border: 1px solid var(--aop-link); border-radius: 4px; background: var(--aop-surface); outline: none; box-shadow: 0 0 0 2px var(--aop-tint); }
html[data-asmr-one-plus-version] body .aop-group-name-input[aria-invalid="true"] { border-color: var(--aop-danger); box-shadow: 0 0 0 2px rgba(193,0,21,.15); }
html[data-asmr-one-plus-version] body .aop-group-more { margin-left: auto; position: relative; display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border: none; border-radius: 50%;
  background: none; color: var(--aop-text-2); font-size: 20px; cursor: pointer; }
html[data-asmr-one-plus-version] body .aop-group-more::before { content: ""; position: absolute; inset: 0; border-radius: inherit; background: currentColor; opacity: 0; transition: opacity .15s; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-group-more:hover::before { opacity: .08; } }
html[data-asmr-one-plus-version] body .aop-group-more[aria-expanded="true"]::before, html[data-asmr-one-plus-version] body .aop-group-more:focus-visible::before { opacity: .12; }
html[data-asmr-one-plus-version] body .aop-group-more:focus-visible { outline: none; }
html[data-asmr-one-plus-version] body .aop-group.aop-group-empty-card { padding-bottom: 12px; }
html[data-asmr-one-plus-version] body .aop-group.aop-group-empty-card .aop-group-head { margin-bottom: 0; }
html[data-asmr-one-plus-version] body .aop-group-hidden-inbox { display: none; }
html[data-asmr-one-plus-version] body .aop-dragging .aop-group-hidden-inbox { display: block; }
html[data-asmr-one-plus-version] body .aop-group { transition: border-color .12s, background-color .12s, box-shadow .12s; }
html[data-asmr-one-plus-version] body .aop-dragging .aop-group:not(.aop-drag-source) { border-style: dashed; border-color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-dragging .aop-group.aop-drop-over { border-style: solid; border-color: var(--aop-link); background: var(--aop-tint); box-shadow: 0 0 0 1px var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-chip[draggable="true"] { cursor: grab; }
html[data-asmr-one-plus-version] body .aop-chip { -webkit-touch-callout: none; user-select: none; -webkit-user-select: none; }
html[data-asmr-one-plus-version] body .aop-chip.aop-chip-dragging { opacity: .4; }
html[data-asmr-one-plus-version] body .aop-chip-name { outline: none; }
html[data-asmr-one-plus-version] body .aop-chip .aop-chip-x { opacity: 0; transition: opacity .12s; }
@media (hover: hover) and (pointer: fine) { html[data-asmr-one-plus-version] body .aop-chips .aop-chip { padding-right: 2px; gap: 4px; } html[data-asmr-one-plus-version] body .aop-chips .aop-chip .aop-chip-x { flex: 0 0 20px; width: 20px; min-width: 20px; height: 20px; font-size: 14px; } }
@media (hover: hover) and (pointer: fine) { html[data-asmr-one-plus-version] body .aop-chip:hover .aop-chip-x, html[data-asmr-one-plus-version] body .aop-chip:focus-within .aop-chip-x { opacity: .7; } html[data-asmr-one-plus-version] body .aop-chip .aop-chip-x:hover { opacity: 1; } }
@media (hover: none), (pointer: coarse) { html[data-asmr-one-plus-version] body .aop-chip .aop-chip-x { display: none; } html[data-asmr-one-plus-version] body .aop-chips .aop-chip { padding-right: 12px; } html[data-asmr-one-plus-version] body .aop-group-more { width: 40px; height: 40px; margin-right: -6px; } }
html[data-asmr-one-plus-version] body .aop-dragging .aop-chip .aop-chip-x { opacity: 0; }
html[data-asmr-one-plus-version] body .aop-add-follow { position: relative; border: none; background: none; color: var(--aop-link); cursor: pointer; font: inherit; font-size: 14px; font-weight: 500; min-height: 36px; padding: 0 12px; border-radius: 4px; margin-left: auto; white-space: nowrap; }
html[data-asmr-one-plus-version] body .aop-add-follow::before { content: ""; position: absolute; inset: 0; border-radius: inherit; background: currentColor; opacity: 0; transition: opacity .15s; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-add-follow:hover::before { opacity: .08; } }
html[data-asmr-one-plus-version] body .aop-add-follow:focus-visible { outline: none; } html[data-asmr-one-plus-version] body .aop-add-follow:focus-visible::before { opacity: .12; }
html[data-asmr-one-plus-version] body .aop-tab-actions { margin-left: auto; display: flex; align-items: center; gap: 2px; }
html[data-asmr-one-plus-version] body .aop-tab-actions > * { margin-left: 0 !important; }
@media (max-width: 700px) {
  html[data-asmr-one-plus-version] body .aop-tabs { flex-wrap: wrap; overflow: visible; }
  html[data-asmr-one-plus-version] body .aop-tab-actions { order: -1; flex: 1 0 100%; justify-content: flex-end; margin: -6px 0 2px; }
}
html[data-asmr-one-plus-version] body .aop-menu-divider { height: 1px; margin: 4px 0; background: var(--aop-divider); }
html[data-asmr-one-plus-version] body .aop-menu-item.aop-menu-danger { color: var(--aop-danger); }

html[data-asmr-one-plus-version] body .aop-backup[open] > summary { color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-backup-menu { top: calc(100% + 4px); width: 240px; padding: 6px 0; gap: 0; background: var(--aop-raised); color: var(--aop-text); border: 0; border-radius: var(--aop-radius); box-shadow: var(--aop-shadow-menu); }
html[data-asmr-one-plus-version] body .aop-backup-menu .aop-btn { justify-content: flex-start; width: 100%; min-height: 40px; padding: 0 16px; border-radius: 0; background: transparent; color: var(--aop-text); box-shadow: none; font-weight: 400; text-align: left; }
html[data-asmr-one-plus-version] body .aop-backup-menu .aop-btn:hover { color: var(--aop-text); background: transparent; }

/* ---------- 数据管理、多设备同步 ---------- */
html[data-asmr-one-plus-version] body .aop-data-row { gap: 24px; padding: 16px 20px; border-bottom: 1px solid var(--aop-divider); }
html[data-asmr-one-plus-version] body .aop-data-row:last-child { border-bottom: 0; }
html[data-asmr-one-plus-version] body .aop-data-hint { color: var(--aop-text); font-size: 14px; line-height: 22px; }
html[data-asmr-one-plus-version] body .aop-data-actions { gap: 8px; }
html[data-asmr-one-plus-version] body .aop-data-actions .aop-data-button, html[data-asmr-one-plus-version] body .aop-sync-actions .aop-data-button {
  width: 168px; min-height: 36px; padding: 0 16px; border: 0; background: transparent; color: var(--aop-link);
  box-shadow: inset 0 0 0 1px var(--aop-outline); font-size: 14px; line-height: 20px;
}
html[data-asmr-one-plus-version] body .aop-sync-actions .aop-data-button { width: auto; }
html[data-asmr-one-plus-version] body .aop-data-actions .aop-data-button:hover, html[data-asmr-one-plus-version] body .aop-sync-actions .aop-data-button:hover { background: transparent; }
html[data-asmr-one-plus-version] body .aop-data-actions .aop-data-danger, html[data-asmr-one-plus-version] body .aop-sync-actions .aop-data-danger { color: var(--aop-danger); box-shadow: inset 0 0 0 1px currentColor; }
html[data-asmr-one-plus-version] body .aop-data-actions .aop-data-button:focus-visible { outline: 2px solid var(--aop-link); outline-offset: 2px; }
html[data-asmr-one-plus-version] body .aop-sync-body { gap: 14px; padding: 20px; }
html[data-asmr-one-plus-version] body .aop-sync-title { font-size: 16px; line-height: 24px; font-weight: 500; color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-sync-help { color: var(--aop-text-2); font-size: 13px; line-height: 20px; }
html[data-asmr-one-plus-version] body .aop-sync-help a { color: var(--aop-link); text-underline-offset: 2px; }
html[data-asmr-one-plus-version] body .aop-sync-field { gap: 6px; }
html[data-asmr-one-plus-version] body .aop-sync-label { color: var(--aop-text-2); font-size: 12px; font-weight: 500; }
html[data-asmr-one-plus-version] body .aop-sync-input {
  min-height: 40px; padding: 0 12px; border: 1px solid var(--aop-outline); border-radius: var(--aop-radius);
  background: transparent; color: var(--aop-text); font-size: 14px; transition: border-color .15s, box-shadow .15s;
}
html[data-asmr-one-plus-version] body .aop-sync-input::placeholder { color: var(--aop-text-3); }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-sync-input:hover { border-color: var(--aop-text-2); } }
html[data-asmr-one-plus-version] body .aop-sync-input:focus, html[data-asmr-one-plus-version] body .aop-sync-input:focus-visible { outline: none; border-color: var(--aop-primary); box-shadow: inset 0 0 0 1px var(--aop-primary); }
html[data-asmr-one-plus-version] body .aop-sync-status { color: var(--aop-text-2); }
html[data-asmr-one-plus-version] body .aop-sync-status.aop-sync-error { color: var(--aop-danger); }
html[data-asmr-one-plus-version] body .aop-sync-actions { gap: 8px; }
html[data-asmr-one-plus-version] body .aop-health { border-left: 4px solid var(--aop-danger); }
html[data-asmr-one-plus-version] body .aop-health-title { color: var(--aop-danger); }
html[data-asmr-one-plus-version] body .aop-health-list { color: var(--aop-text); }

/* ---------- 首页“继续收听”、作品页音轨提示、单人出演开关 ---------- */
html[data-asmr-one-plus-version] body .aop-track-hint { color: inherit; }
html[data-asmr-one-plus-version] body .aop-track-hint-text { font-variant-numeric: tabular-nums; }
html[data-asmr-one-plus-version] body .aop-track-clear {
  position: relative; display: inline-flex; align-items: center; min-height: 28px; padding: 0 10px; border: 0; border-radius: var(--aop-radius);
  background: transparent; color: var(--aop-text-2); box-shadow: inset 0 0 0 1px var(--aop-outline); font-size: 12px; font-weight: 500; overflow: hidden;
}
html[data-asmr-one-plus-version] body .aop-track-clear:hover { background: transparent; }
html[data-asmr-one-plus-version] body .q-item.bg-teal .aop-track-clear { color: #fff; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .7); }
html[data-asmr-one-plus-version] body .aop-track-hint.aop-track-done .aop-track-hint-text { color: var(--aop-success); }
html[data-asmr-one-plus-version] body .q-item.bg-teal .aop-track-hint.aop-track-done .aop-track-hint-text { color: #fff; }
html[data-asmr-one-plus-version] body .aop-solo-works {
  position: relative; min-height: 32px; padding: 0 12px; border: 0; border-radius: 16px; overflow: hidden;
  background: transparent; color: var(--aop-text); box-shadow: inset 0 0 0 1px var(--aop-outline); font-size: 14px; font-weight: 500;
}
html[data-asmr-one-plus-version] body .aop-solo-works:hover { background: transparent; }
html[data-asmr-one-plus-version] body .aop-solo-works[aria-pressed="true"] { color: var(--aop-link); background: var(--aop-tint-strong); box-shadow: none; }

/* ---------- 侧栏角标、星标 ---------- */
html[data-asmr-one-plus-version] body .aop-nav-badge { min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: var(--aop-primary); color: #fff; font-size: 10px; font-weight: 500; line-height: 16px; box-shadow: 0 0 0 2px var(--aop-surface); font-variant-numeric: tabular-nums; }
html[data-asmr-one-plus-version] body .aop-nav-badge[data-tone="warn"] { background: #d32f2f; }
html[data-asmr-one-plus-version] body .aop-nav-badge.aop-nav-badge-dot { min-width: 8px; width: 8px; height: 8px; top: 2px; right: 2px; }

/* ---------- 字幕标记面板 ---------- */
html[data-asmr-one-plus-version] body .aop-marks-backdrop { background: rgba(0, 0, 0, .4); }
html[data-asmr-one-plus-version] body .aop-marks-sheet { background: var(--aop-surface); color: var(--aop-text); border-radius: var(--aop-radius-lg); box-shadow: var(--aop-shadow-dialog); }
html[data-asmr-one-plus-version] body .aop-marks-head { gap: 8px; padding: 16px 8px 4px 20px; }
html[data-asmr-one-plus-version] body .aop-marks-heading h2 { font-size: 18px; line-height: 26px; font-weight: 500; }
html[data-asmr-one-plus-version] body .aop-marks-close { position: relative; overflow: hidden; color: var(--aop-text-2); }
html[data-asmr-one-plus-version] body .aop-marks-close:hover { background: none; color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-marks-tabs { gap: 0; padding: 0 8px; border-bottom: 1px solid var(--aop-divider); }
html[data-asmr-one-plus-version] body .aop-marks-tab {
  position: relative; display: inline-flex; align-items: center; gap: 4px; min-height: 44px; padding: 0 14px; margin: 0;
  border: 0; background: none; color: var(--aop-text-2); font-size: 14px; font-weight: 500; overflow: visible;
}
html[data-asmr-one-plus-version] body .aop-marks-tab::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 2px; border-radius: 2px 2px 0 0; background: currentColor; transform: scaleX(0); transition: transform .2s; }
html[data-asmr-one-plus-version] body .aop-marks-tab[aria-selected="true"] { color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-marks-tab[aria-selected="true"]::after { transform: none; }
html[data-asmr-one-plus-version] body .aop-marks-body { padding: 4px 0 8px; }
html[data-asmr-one-plus-version] body .aop-marks-empty { color: var(--aop-text-2); }
html[data-asmr-one-plus-version] body .aop-marks-row, html[data-asmr-one-plus-version] body .aop-marks-line { gap: 0; padding: 0 8px 0 12px; transition: background-color .15s; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-marks-row:hover, html[data-asmr-one-plus-version] body .aop-marks-line:hover { background: var(--aop-hover); } }
html[data-asmr-one-plus-version] body .aop-marks-jump { gap: 14px; padding: 10px 8px; border-radius: var(--aop-radius); font-size: 14px; line-height: 22px; }
html[data-asmr-one-plus-version] body .aop-marks-time { min-width: 52px; color: var(--aop-link); font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; }
html[data-asmr-one-plus-version] body .aop-marks-tool { position: relative; overflow: hidden; color: var(--aop-text-3); }
html[data-asmr-one-plus-version] body .aop-marks-tool:hover { background: none; color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-marks-danger:hover { color: var(--aop-danger); }
html[data-asmr-one-plus-version] body .aop-marks-search {
  width: calc(100% - 40px); min-height: 40px; margin: 8px 20px; padding: 0 12px; border: 1px solid var(--aop-outline); border-radius: var(--aop-radius);
  background: transparent; color: var(--aop-text); font-size: 14px; transition: border-color .15s, box-shadow .15s;
}
html[data-asmr-one-plus-version] body .aop-marks-search::placeholder { color: var(--aop-text-3); }
html[data-asmr-one-plus-version] body .aop-marks-search:focus { outline: none; border-color: var(--aop-primary); box-shadow: inset 0 0 0 1px var(--aop-primary); }
html[data-asmr-one-plus-version] body .aop-marks-layer button:focus-visible { outline: 2px solid var(--aop-link); outline-offset: -2px; }
html[data-asmr-one-plus-version] body .aop-marks-delete-all { position: relative; overflow: hidden; min-height: 32px; padding: 0 12px; border-radius: var(--aop-radius); color: var(--aop-danger); font-size: 13px; font-weight: 500; transition: background-color .15s; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-marks-delete-all:hover { background: var(--aop-hover); } }
html[data-asmr-one-plus-version] body .aop-marks-pin { color: var(--aop-text-3); opacity: 1; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-marks-pin:hover { color: var(--aop-text-2); } }
html[data-asmr-one-plus-version] body .aop-marks-marked .aop-marks-pin, html[data-asmr-one-plus-version] body .aop-marks-marked .aop-marks-pin:hover { color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-marks-lyric-pick { position: relative; overflow: hidden; border-radius: var(--aop-radius); color: var(--aop-text-2); font-weight: 500; }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-marks-lyric-pick:hover { background: var(--aop-hover); } }
html[data-asmr-one-plus-version] body .aop-marks-line.aop-marks-current { background: var(--aop-tint); }
html[data-asmr-one-plus-version] body .aop-marks-line.aop-marks-current .aop-marks-text { color: var(--aop-link); }
html[data-asmr-one-plus-version] body .aop-marks-marked .aop-marks-time { font-weight: 600; }

/* ---------- “回到 xx:xx”提示：和网站提示条同款的深色小条，位置由脚本避开字幕条和播放器 ---------- */
@keyframes aop-pill-in { from { opacity: 0; transform: translate(-50%, 8px); } }

/* ---------- 播放器上的书签按钮角标、字幕行上的书签 ---------- */
html[data-asmr-one-plus-version] body [data-aop-marks-btn]:not([data-count="0"])::after {
  top: 2px; right: 2px; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px;
  background: var(--aop-primary); color: #fff; font-size: 10px; font-weight: 500; line-height: 16px; font-variant-numeric: tabular-nums;
  box-shadow: 0 0 0 2px var(--aop-surface);
}
html[data-asmr-one-plus-version] body .aop-line-pin { overflow: hidden; color: var(--aop-text-3); opacity: 1; }
html[data-asmr-one-plus-version] body .aop-line-pin:hover { background: none; color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-line-pin[data-marked="true"] { color: var(--aop-link); opacity: 1; }

/* ---------- 窄屏 ---------- */
@media (max-width: 700px) {
  html[data-asmr-one-plus-version] body .aop-head { margin-bottom: 12px; }
  html[data-asmr-one-plus-version] body .aop-group { padding: 10px 12px 12px; }
  html[data-asmr-one-plus-version] body .aop-tab { padding: 0 12px; }
  html[data-asmr-one-plus-version] body .aop-data-row { padding: 16px; }
  html[data-asmr-one-plus-version] body .aop-data-actions .aop-data-button { width: 100%; }
  html[data-asmr-one-plus-version] body .aop-data-actions .aop-backup-menu { width: auto; box-shadow: none; border: 1px solid var(--aop-divider); background: var(--aop-surface); }
  html[data-asmr-one-plus-version] body .aop-marks-sheet { border-radius: 16px 16px 0 0; }
  html[data-asmr-one-plus-version] body .aop-marks-sheet::before { content: ""; display: block; flex: none; width: 32px; height: 4px; margin: 8px auto 0; border-radius: 2px; background: var(--aop-outline); }
  html[data-asmr-one-plus-version] body .aop-marks-head { padding-top: 6px; }
  html[data-asmr-one-plus-version] body .aop-marks-body { padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px)); }
}
/* ---------- 触屏：手指好点，同时不让按钮显得臃肿 ---------- */
@media (hover: none), (pointer: coarse) {
  html[data-asmr-one-plus-version] body .aop-btn { min-height: 40px; padding: 0 16px; font-size: 14px; }
  html[data-asmr-one-plus-version] body .aop-row .aop-actions .aop-btn { min-height: 36px; padding: 0 14px; }
  html[data-asmr-one-plus-version] body .aop-head .aop-btn.aop-flat, html[data-asmr-one-plus-version] body .aop-actions .aop-btn.aop-flat { border: 0; }
  html[data-asmr-one-plus-version] body .aop-backup-menu .aop-btn { min-height: 48px; }
  html[data-asmr-one-plus-version] body .aop-data-actions .aop-data-button { min-height: 44px; }
  html[data-asmr-one-plus-version] body .aop-tab { min-height: 48px; }
  html[data-asmr-one-plus-version] body .aop-refresh { width: 44px; height: 44px; min-width: 44px; min-height: 44px; }
  html[data-asmr-one-plus-version] body .aop-group-tools button { min-height: 36px; padding: 0 10px; font-size: 14px; }
  html[data-asmr-one-plus-version] body .aop-add-group { min-height: 44px; }
  html[data-asmr-one-plus-version] body .aop-chip { min-height: 36px; gap: 4px; padding: 0 2px 0 12px; }
  html[data-asmr-one-plus-version] body .aop-chip-name { padding: 8px 2px 8px 0; }
  html[data-asmr-one-plus-version] body .aop-chip .aop-chip-move, html[data-asmr-one-plus-version] body .aop-chip-x { flex-basis: 32px; width: 32px; min-width: 32px; height: 32px; min-height: 32px; }
  html[data-asmr-one-plus-version] body .aop-chip-x { font-size: 18px; }
  html[data-asmr-one-plus-version] body .aop-menu-item { min-height: 48px; }
  html[data-asmr-one-plus-version] body .aop-track-clear { min-height: 32px; padding: 0 12px; }
  html[data-asmr-one-plus-version] body .aop-solo-works { min-height: 36px; }
  html[data-asmr-one-plus-version] body .aop-marks-search { min-height: 44px; font-size: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  html[data-asmr-one-plus-version] body .aop-menu{ animation: none; transition: none; }
  html[data-asmr-one-plus-version] body .aop-tab::after, html[data-asmr-one-plus-version] body .aop-marks-tab::after { transition: none; }
}


html[data-asmr-one-plus-version] body .aop-sync-folds { max-width: 560px; border: 1px solid var(--aop-divider); border-radius: var(--aop-radius); overflow: hidden; }
html[data-asmr-one-plus-version] body .aop-sync-fold + .aop-sync-fold { border-top: 1px solid var(--aop-divider); }
html[data-asmr-one-plus-version] body .aop-sync-fold-head { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 12px 0 14px; cursor: pointer; list-style: none;
  font-size: 14px; font-weight: 500; color: var(--aop-text); outline: none; user-select: none; -webkit-tap-highlight-color: transparent; transition: background-color .15s; }
html[data-asmr-one-plus-version] body .aop-sync-fold-head::-webkit-details-marker { display: none; }
html[data-asmr-one-plus-version] body .aop-sync-fold-head::marker { content: ""; }
html[data-asmr-one-plus-version] body .aop-sync-fold-title { flex: 1; min-width: 0; }
html[data-asmr-one-plus-version] body .aop-sync-fold-icon { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; font-size: 20px; color: var(--aop-text-2); transition: transform .2s ease; }
html[data-asmr-one-plus-version] body .aop-sync-fold[open] > .aop-sync-fold-head .aop-sync-fold-icon { transform: rotate(180deg); }
@media (hover: hover) { html[data-asmr-one-plus-version] body .aop-sync-fold-head:hover { background: var(--aop-hover); } }
html[data-asmr-one-plus-version] body .aop-sync-fold-head:focus-visible { background: var(--aop-hover); box-shadow: inset 0 0 0 2px var(--aop-tint-strong); }
html[data-asmr-one-plus-version] body .aop-sync-fold-head:focus:not(:focus-visible) { outline: none; box-shadow: none; }
html[data-asmr-one-plus-version] body .aop-sync-guide > .aop-sync-steps, html[data-asmr-one-plus-version] body .aop-sync-guide > .aop-sync-help, html[data-asmr-one-plus-version] body .aop-sync-fold-body { margin-left: 14px; margin-right: 14px; }
html[data-asmr-one-plus-version] body .aop-sync-steps { margin: 0 14px 8px; padding-left: 20px; font-size: 13px; line-height: 22px; color: var(--aop-text); }
html[data-asmr-one-plus-version] body .aop-sync-steps li { margin: 2px 0; padding-left: 2px; }
html[data-asmr-one-plus-version] body .aop-sync-steps a { color: var(--aop-link); font-weight: 500; }
html[data-asmr-one-plus-version] body .aop-sync-guide > .aop-sync-help { margin-top: 0; margin-bottom: 14px; }
html[data-asmr-one-plus-version] body .aop-sync-fold-body { padding: 2px 0 14px; }
html[data-asmr-one-plus-version] body .aop-sync-fold-body .aop-sync-field { max-width: none; }
@media (hover: none), (pointer: coarse) { html[data-asmr-one-plus-version] body .aop-sync-fold-head { min-height: 48px; } }
@media (prefers-reduced-motion: reduce) { html[data-asmr-one-plus-version] body .aop-sync-fold-icon, html[data-asmr-one-plus-version] body .aop-sync-fold-head { transition: none; } }

html[data-asmr-one-plus-version] body .aop-work-progress { display: flex; align-items: center; justify-content: flex-end; margin: 0 0 4px; }
html[data-asmr-one-plus-version] body .aop-work-host { position: relative; }
html[data-asmr-one-plus-version] body .aop-work-crumbs { padding-right: 132px; box-sizing: border-box; }
html[data-asmr-one-plus-version] body .aop-work-progress.aop-work-inline { position: absolute; top: 0; right: 4px; margin: 0; z-index: 1; }
html[data-asmr-one-plus-version] body .aop-work-clear { position: relative; overflow: hidden; display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 8px 0 6px; border: 0; border-radius: var(--aop-radius); background: transparent; color: var(--aop-text-2); font: 500 12px/1 inherit; letter-spacing: .02em; cursor: pointer; white-space: nowrap; transition: color .15s, background-color .15s; }
html[data-asmr-one-plus-version] body .aop-work-clear .q-icon { font-size: 16px; }
html[data-asmr-one-plus-version] body .aop-work-clear:hover { color: var(--aop-text); background: var(--aop-hover); }
html[data-asmr-one-plus-version] body .aop-work-clear:active { background: var(--aop-tint); }
html[data-asmr-one-plus-version] body .aop-work-clear:focus-visible { outline: 2px solid var(--aop-link); outline-offset: 1px; }
@media (hover: none), (pointer: coarse) { html[data-asmr-one-plus-version] body .aop-work-clear { height: 32px; } html[data-asmr-one-plus-version] body .aop-work-crumbs { min-height: 32px; display: flex; align-items: center; flex-wrap: wrap; } }
@media (max-width: 600px) { html[data-asmr-one-plus-version] body .aop-work-clear > span { display: none; } html[data-asmr-one-plus-version] body .aop-work-clear { padding: 0 8px; } html[data-asmr-one-plus-version] body .aop-work-crumbs { padding-right: 44px; } }

/* 进行中的按钮：转圈指示，按钮保持可读，鼠标显示等待 */
html[data-asmr-one-plus-version] body .aop-btn.aop-busy { display: inline-flex; align-items: center; justify-content: center; gap: 8px; cursor: progress; }
html[data-asmr-one-plus-version] body .aop-btn.aop-busy:disabled { opacity: .8; }
html[data-asmr-one-plus-version] body .aop-refresh { display: inline-flex; align-items: center; justify-content: center; }
html[data-asmr-one-plus-version] body .aop-refresh .aop-refresh-icon { display: block; width: 20px; height: 20px; font-size: 20px; line-height: 0; transform-origin: 50% 50%; }
html[data-asmr-one-plus-version] body .aop-refresh .aop-refresh-icon svg { display: block; width: 100%; height: 100%; }
html[data-asmr-one-plus-version] body .aop-refresh.aop-loading { color: var(--aop-link); opacity: 1; }
html[data-asmr-one-plus-version] body .aop-refresh.aop-loading .aop-refresh-icon { animation: aop-spin 1s linear infinite; }
@media (prefers-reduced-motion: reduce) { html[data-asmr-one-plus-version] body .aop-refresh.aop-loading .aop-refresh-icon { animation-duration: 2.4s; } }
html[data-asmr-one-plus-version] body .aop-spinner { width: 14px; height: 14px; box-sizing: border-box; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: aop-spin .7s linear infinite; flex: none; }
@keyframes aop-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { html[data-asmr-one-plus-version] body .aop-spinner { animation-duration: 1.8s; } }

/* 标记：删除时那一行淡出收起；标题栏的 ⋮ */
html[data-asmr-one-plus-version] body .aop-marks-row.aop-marks-leaving { overflow: hidden; opacity: 0; height: 0 !important; min-height: 0; padding-top: 0; padding-bottom: 0; transition: opacity .12s ease, height .18s ease, padding .18s ease; pointer-events: none; }
html[data-asmr-one-plus-version] body .aop-marks-more[hidden] { display: none; }
`;
  /*! 攒好条件再搜：在作品页和搜索结果页，网站一改搜索条件（搜索框加减标签、标签菜单的“筛选”和“排除”、标题里标签的 ×）就马上重新搜，没法接着挑标签。
   * 这里把改动先存在 state.terms，只更新搜索框，点搜索框里冒出来的放大镜或在空输入框里按回车才搜。直接点标签、首页和其他页面照旧。
   * 网站这些组件都通过同一个计算属性 keyword 读写搜索条件，所以在组件实例上盖一层同名属性；列表页自己的 keyword 不动，它一变就会重新请求；标题里的 × 另外在 holdTitleTerms 里接管。
   * terms 为 null 表示没有改动，空字符串表示条件被清空。 */
  Object.assign(MESSAGES["zh-CN"], {
    pendingSearch: "搜索",
    pendingSearchHint: (n) => n ? `按现在的 ${n} 个条件搜索` : "条件已清空，搜索全部作品",
    pendingAlready: (name) => name ? `「${name}」已在搜索条件里` : "这个条件已经加过了",
    pendingRestore: "已从条件里去掉，再点一次恢复"
  });
  Object.assign(MESSAGES.en, {
    pendingSearch: "Search",
    pendingSearchHint: (n) => n ? `Search with ${plural(n, "term", "terms")}` : "No terms left: show all works",
    pendingAlready: (name) => name ? `"${name}" is already in your search` : "Already in your search",
    pendingRestore: "Removed from your terms. Click again to restore"
  });
  Object.assign(MESSAGES.ja, {
    pendingSearch: "検索",
    pendingSearchHint: (n) => n ? `今の${n}件の条件で検索` : "条件なし：すべての作品を表示",
    pendingAlready: (name) => name ? `「${name}」はすでに検索条件にあります` : "すでに検索条件にあります",
    pendingRestore: "条件から外しました。もう一度押すと戻ります"
  });
  Object.assign(MESSAGES["zh-CN"].featureNames, { "pending-search": "攒好条件再搜" });
  Object.assign(MESSAGES.en.featureNames, { "pending-search": "Collect search terms first" });
  Object.assign(MESSAGES.ja.featureNames, { "pending-search": "条件をまとめて検索" });
  var LAST_KEYWORD_KEY = "lastKeywordBeforeLeave";
  var SEARCH_BOX_HOSTS = ["MainLayout", "BiggerSearchDialog"];
  var SEARCH_MENU_HOSTS = ["AdvanceSearchMenu", "AgeCategorySearchMenu"];
  var pendingSearchFeature = {
    name: "pending-search",
    init(vm) {
      const Vue = vm.$root.constructor;
      const router = vm.$router;
      if (typeof Vue.observable !== "function" || typeof Vue.mixin !== "function" || !router) throw new Error("网站的 Vue 或路由和脚本对不上");
      GM_addStyle(`
      .aop-pending-go { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; height: 40px; padding: 0;
        border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
      .aop-pending-go .material-icons { font-size: 24px; }
      .aop-pending-go:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
      /*! 放大镜贴在网站的清除 × 左边，颜色跟着 × 走。位置用绝对定位，另从输入框里让出同样宽的空当（见 ensure），标签和搜索框都不会移位。
       * 标签多到换行时搜索框会滚动，× 和放大镜用 sticky 留在看得见的那一行。 */
      [data-aop-pending] .q-field__append { position: sticky; top: 0; }
      [data-aop-pending] .q-field__native { padding-right: 34px; }
      [data-aop-pending] .q-field__native > input { flex-basis: 0; width: var(--aop-pending-input); min-width: 0; }
      /*! z-index：图标字体还没加载时 × 会显示成一串字盖过来，点放大镜会误点成清除。 */
      .aop-pending-icon { position: absolute; top: 0; right: calc(100% - 6px); width: 40px; z-index: 1; }
      /*! 条件清空后网站在 × 的位置放一个点不了的放大镜，用我们的盖上，免得并排两个。 */
      [data-aop-pending="empty"] .q-field__append > .q-icon { visibility: hidden; }
      [data-aop-pending="empty"] .aop-pending-icon { right: -8px; }
      /*! 标题里去掉但还没搜的标签：变淡、划掉，× 转成 +，再点一次恢复。 */
      [data-aop-off] { opacity: .55; }
      [data-aop-off]::after { content: ""; position: absolute; left: 12px; right: 40px; top: 50%; border-top: 1px solid; pointer-events: none; }
      [data-aop-off] .q-icon { transform: rotate(45deg); }
      .aop-pending-dialog { display: flex; margin: 0 8px 8px auto; padding: 0 16px; color: var(--q-color-primary, #1976d2); font-size: 14px; font-weight: 500; }
      .body--dark .aop-pending-dialog { color: #90caf9; }
      .aop-pending-dialog:hover { background: rgba(127, 127, 127, .15); }
    `);
      const doc = pageWindow.document;
      const state = Vue.observable({ terms: null });
      const taken = new WeakSet();
      let lastSearch = "";
      let fromMenu = false;
      let applied = false;
      let dialogHost = null;
      let worksHost = null;
      /*! 三种作品页的路由名：work、work-1、work-legacy；列表页是 works，不能算进来。 */
      const isWorkRoute = (route) => /^work(?:-|$)/.test(route?.name || "");
      /*! 没有 keyword 的 works 是首页，在那里搜索照旧马上搜。 */
      const isListRoute = (route) => route?.name === "works" && Boolean(route.query.keyword);
      const holds = () => isWorkRoute(vm.$route) || isListRoute(vm.$route);
      let parse = () => [];
      const termsOf = (text) => [...new Set(parse(text || "").map(String))];
      /*! 返回条件是不是真的变了。 */
      const change = (previous, text) => {
        const next = termsOf(text).join(" ");
        const before = termsOf(state.terms ?? previous).join(" ");
        if (state.terms == null) lastSearch = previous;
        const changed = next !== termsOf(lastSearch).join(" ");
        state.terms = changed ? next : null;
        /*! 网站会把 keyword 的变化记成“上次搜索”，保活的列表页随后会拿它在后台重新请求；还没真的搜，改回去。 */
        Vue.nextTick(() => {
          if (holds()) vm.$q.sessionStorage.set(LAST_KEYWORD_KEY, lastSearch);
        });
        return next !== before;
      };
      const takeOver = (host) => {
        const name = host.$options.name;
        const isMenu = SEARCH_MENU_HOSTS.includes(name);
        if (!isMenu && !SEARCH_BOX_HOSTS.includes(name) || taken.has(host)) return;
        let proto = Object.getPrototypeOf(host);
        while (proto && !Object.hasOwn(proto, "keyword")) proto = Object.getPrototypeOf(proto);
        const native = proto && Object.getOwnPropertyDescriptor(proto, "keyword");
        if (!native?.get || !native.set) return;
        taken.add(host);
        const active = () => holds() && (!isMenu || fromMenu);
        Object.defineProperty(host, "keyword", {
          configurable: true,
          enumerable: true,
          get() {
            const current = native.get.call(host);
            if (!active()) return current;
            const { terms } = state;
            return terms == null ? current : terms;
          },
          set(text) {
            if (!active()) {
              applied = text !== native.get.call(host);
              return native.set.call(host, text);
            }
            parse = (value) => host.parseKeyword(value).keywords;
            applied = change(native.get.call(host), text);
          }
        });
        if (name === "BiggerSearchDialog") {
          dialogHost = host;
          host.$once("hook:destroyed", () => {
            if (dialogHost === host) dialogHost = null;
          });
        }
      };
      /*! 点“筛选”时标签已经在条件里，网站什么都不做，看起来像坏了，这时给一句提示。
       * 是否已有由网站自己的方法判断：它跑完没有改 keyword，或者改了等于没改，就是已经有了。 */
      const hintRepeats = (host) => {
        if (!SEARCH_MENU_HOSTS.includes(host.$options.name)) return;
        for (const method of ["addToCurrentSearch", "excludeFromSearch"]) {
          const native = host[method];
          if (typeof native !== "function") continue;
          host[method] = (...args) => {
            applied = false;
            const result = native(...args);
            if (!applied) notify(vm, tr("pendingAlready", host.searchContent));
            return result;
          };
        }
      };
      /*! 直接点标签是马上单独搜它。点的正好就是当前这次搜索时网站不会跳转，没搜的改动要自己丢掉，在作品页还要自己跳过去。 */
      const directSearch = (host) => {
        const native = host.startNewSearch;
        if (!SEARCH_MENU_HOSTS.includes(host.$options.name) || typeof native !== "function") return;
        host.startNewSearch = (...args) => {
          fromMenu = false;
          applied = false;
          const result = native(...args);
          if (!applied && state.terms != null) {
            const { keyword } = host;
            state.terms = null;
            if (isWorkRoute(vm.$route)) router.push({ name: "works", query: { keyword } }).catch(() => {
            });
          }
          return result;
        };
      };
      /*! 搜索结果页标题里标签的 ×：先从条件里去掉，再点一次放回原来的位置。 */
      const holdTitleTerms = (host) => {
        const native = host.removeSpecialTerm;
        if (host.$options.name !== "Works" || typeof native !== "function") return;
        worksHost = host;
        host.removeSpecialTerm = (term) => {
          if (!isListRoute(vm.$route)) return native(term);
          parse = (value) => host.parseKeyword(value).keywords;
          const text = String(term);
          const base = termsOf(host.keyword);
          const now = termsOf(state.terms ?? host.keyword);
          const next = now.includes(text) ? now.filter((item) => item !== text) : [
            ...base.filter((item) => item === text || now.includes(item)),
            ...now.filter((item) => !base.includes(item))
          ];
          change(host.keyword, next.join(" "));
        };
      };
      const adopt = (host) => {
        hintRepeats(host);
        directSearch(host);
        holdTitleTerms(host);
      };
      /*! 以后新建的组件在创建时接管（放大的搜索框一创建就会读写 keyword，晚了就跳走了），已有的现在逐个接管。 */
      Vue.mixin({
        beforeCreate() {
          try {
            takeOver(this);
          } catch (err) {
            console.error(LOG_PREFIX, "攒好条件再搜", err);
          }
        },
        created() {
          adopt(this);
        }
      });
      (function walk(node) {
        takeOver(node);
        adopt(node);
        if (taken.has(node)) node.$forceUpdate();
        node.$children.forEach(walk);
      })(vm.$root);
      /*! 直接点标签和点标签菜单走的是同一个组件，靠点击位置区分；标记只在这一次点击里有效。 */
      doc.addEventListener("click", (event) => {
        fromMenu = Boolean(event.target.closest?.(".q-menu"));
        if (fromMenu) setTimeout(() => {
          fromMenu = false;
        }, 0);
      }, true);
      const search = () => {
        if (state.terms == null) return;
        const keyword = state.terms;
        dialogHost?.hide?.();
        router.push({ name: "works", query: keyword ? { keyword } : {} }).catch(() => {
        });
      };
      /*! 没搜的改动只在边看边挑时保留：从列表或别的作品点进作品页、同一次搜索里翻页。
       * 浏览器前进后退、回到列表、去别的页面都丢掉，搜索框就和看到的结果对得上。 */
      let settled = pageWindow.location.href;
      let viaHistory = false;
      router.beforeEach((to, from, next) => {
        /*! 前进后退时地址栏先变、路由后变；点链接和脚本跳转正好相反。 */
        viaHistory = pageWindow.location.href !== settled;
        next();
      });
      router.afterEach((to, from) => {
        settled = pageWindow.location.href;
        const samePage = isListRoute(to) && isListRoute(from) && to.query.keyword === from.query.keyword;
        if (viaHistory || !isWorkRoute(to) && !samePage) state.terms = null;
      });
      const isSearchInput = (node) => {
        for (let n = node; n; n = n.parentElement) {
          for (let comp = n.__vue__; comp; comp = comp.$parent) if (comp.$options.name === "Search") return true;
          if (n.classList.contains("q-select")) return false;
        }
        return false;
      };
      /*! 输入框里有字时回车照旧是把它加成条件，空着时回车才是开始搜索。 */
      doc.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing || state.terms == null || !holds()) return;
        if (event.target.tagName !== "INPUT" || event.target.value.trim() || !isSearchInput(event.target)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        event.target.blur();
        search();
      }, true);
      /*! 输入框里还没提交的字会在失去焦点后稍晚一点变成条件，等一下再搜，免得漏掉。 */
      const go = () => {
        if (isSearchInput(doc.activeElement)) doc.activeElement.blur();
        setTimeout(search, 50);
      };
      const stop = (event) => event.stopPropagation();
      /*! 图标在搜索框里面，点它或用 Tab 选中它都不该让搜索框得到焦点（标签放不下时会弹出放大的搜索框），所以不往外传。 */
      const icon = el("button", {
        type: "button",
        class: "aop-pending-go aop-pending-icon",
        onmousedown: (event) => {
          event.preventDefault();
          event.stopPropagation();
        },
        onmouseup: stop,
        ontouchstart: stop,
        onfocusin: stop,
        onfocusout: stop,
        onkeydown: stop,
        onkeyup: stop,
        onclick: (event) => {
          event.preventDefault();
          event.stopPropagation();
          go();
        }
      }, el("i", { class: "material-icons", "aria-hidden": "true" }, "search"));
      const dialogGo = el("button", { type: "button", class: "aop-pending-go aop-pending-dialog", onclick: go });
      let drawn = null;
      let marked = null;
      const markTitle = () => {
        const chips = worksHost?.$el?.querySelectorAll?.("h1.text-h5 > span.inline-block > .q-chip") || [];
        const terms = worksHost?.parsedKeyword?.specialTerms || [];
        const kept = state.terms != null && isListRoute(vm.$route) && chips.length === terms.length ? termsOf(state.terms) : null;
        chips.forEach((chip, index) => {
          const off = Boolean(kept) && !kept.includes(String(terms[index]));
          if (off === chip.hasAttribute("data-aop-off")) return;
          chip.toggleAttribute("data-aop-off", off);
          if (off) chip.title = tr("pendingRestore");
          else chip.removeAttribute("title");
        });
      };
      const ensure = () => {
        markTitle();
        const show = state.terms != null && holds();
        if (!show) {
          icon.remove();
          dialogGo.remove();
          if (marked) {
            marked.removeAttribute("data-aop-pending");
            marked.scrollTop = 0;
          }
          drawn = marked = null;
          return;
        }
        const count = termsOf(state.terms).length;
        const box = doc.querySelector(".q-header .q-toolbar > .q-select");
        const append = box?.querySelector(".q-field__append");
        if (append) {
          if (marked !== box) {
            /*! 34px 是放大镜占的宽度（40px 减去和 × 重叠的内边距）；输入框让出这么多，搜索框总宽就不变。 */
            const input = box.querySelector(".q-field__native > input");
            if (input) box.style.setProperty("--aop-pending-input", `${Math.max(0, input.offsetWidth - 34)}px`);
            marked = box;
          }
          const mark = count ? "changed" : "empty";
          if (box.getAttribute("data-aop-pending") !== mark) box.setAttribute("data-aop-pending", mark);
          if (icon.parentElement !== append) append.prepend(icon);
        }
        const card = dialogHost && [...doc.querySelectorAll(".q-dialog .q-dialog-plugin")].find((node) => {
          for (let comp = node.__vue__; comp; comp = comp.$parent) if (comp === dialogHost) return true;
          return false;
        });
        if (card) {
          if (dialogGo.parentElement !== card) card.append(dialogGo);
        } else dialogGo.remove();
        const key = `${currentLocale()}\n${state.terms}`;
        if (drawn === key) return;
        drawn = key;
        dialogGo.textContent = tr("pendingSearch");
        for (const button of [icon, dialogGo]) {
          button.title = tr("pendingSearchHint", count);
          button.setAttribute("aria-label", button.title);
        }
        /*! 搜索框只有一行高，标签换行时把最后一个滚进来，刚加的才看得见。 */
        const last = box && [...box.querySelectorAll(".q-chip")].pop();
        if (last && box.scrollHeight > box.clientHeight && !box.contains(doc.activeElement)) {
          const chip = last.getBoundingClientRect();
          const frame = box.getBoundingClientRect();
          box.scrollTop += chip.top + chip.height / 2 - (frame.top + frame.height / 2);
        }
      };
      const schedule = throttleFrame(ensure);
      vm.$watch(() => [state.terms, holds()], schedule);
      new MutationObserver(() => {
        if (state.terms != null) schedule();
      }).observe(doc.body, { childList: true, subtree: true });
      onLocaleChange(schedule);
    }
  };
  /*! 启动入口：等待网站 Vue 实例就绪，再初始化各功能；各页面自己负责在离开时解除监听。 */
  "use strict";
  function main() {
    if (pageWindow.location.protocol !== "https:" || !Object.hasOwn(SITE_API_KEYS, siteHost)) return;
    const features = [siteRenameFeature, progressFeature, backgroundPlaybackFeature, marksFeature, favoritesFeature, soloWorksFeature, pendingSearchFeature, playlistRemoveFeature, playerHintsFeature, pipLyricsFeature, dataManagementFeature, mobileLayoutFeature, syncFeature];
    pageWindow.document.documentElement.setAttribute("data-asmr-one-plus-version", SCRIPT_VERSION);
    storage.remove(LEGACY_CONTINUE_HIDDEN_KEY);
    for (const key of ["lyric-card-pos", "lyric-card-pos2", "lyric-bar-selector"]) storage.remove(key);
    log(`脚本 ${SCRIPT_VERSION} 已注入，等待网站加载…`);
    GM_addStyle(BASE_CSS);
    if (featureToggles.enabled("subtitle-marks")) lyricColor.install();
    waitForApp().then((vm) => {
      watchLocale(vm);
      dialogVm = vm;
      /*! 字幕同步要用字幕标记里读字幕和播放位置的方法，字幕标记关掉时也要让这些方法能用。 */
      marksFeature.vm = vm;
      /*! 播放进度和播放历史共用同一套记录播放位置的逻辑，两个都关掉时才整个不启动；字幕下载、乱码修正和字幕条同步原本挂在这里，这时单独启动，字幕照常能用。 */
      const recording = featureToggles.enabled("progress") || featureToggles.enabled("history");
      if (!recording) startSubtitleSync(vm);
      for (const feature of features) {
        const off = feature === progressFeature ? !recording : TOGGLEABLE_FEATURES.includes(feature.name) && !featureToggles.enabled(feature.name);
        if (off) {
          log(`${feature.name} 已在功能开关里关闭`);
          continue;
        }
        try {
          feature.init(vm);
        } catch (err) {
          console.error(LOG_PREFIX, `${feature.name} 启动失败`, err);
          healthMonitor.featureFailed(feature.name);
        }
      }
      GM_addStyle(POLISH_CSS);
      try {
        healthMonitor.init(vm);
      } catch (err) {
        console.error(LOG_PREFIX, "自检启动失败", err);
      }
      log("已加载");
    }).catch((err) => console.error(LOG_PREFIX, err));
  }
  main();
})();
