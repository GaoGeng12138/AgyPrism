; AgyPrism Windows Standard Setup Wizard (Inno Setup 6)
#ifndef AppVersion
  #define AppVersion "0.6.4"
#endif
#ifndef BinPath
  #define BinPath "..\..\target\agyprism-windows-amd64.exe"
#endif

[Setup]
AppId={{8E4C7D2A-5B19-4F3E-9A62-1C8D0E4F7A91}
AppName=AgyPrism
AppVersion={#AppVersion}
AppVerName=AgyPrism v{#AppVersion}
AppPublisher=GaoGeng12138
AppPublisherURL=https://github.com/GaoGeng12138/AgyPrism
AppSupportURL=https://github.com/GaoGeng12138/AgyPrism/issues
AppUpdatesURL=https://github.com/GaoGeng12138/AgyPrism/releases
DefaultDirName={localappdata}\Programs\AgyPrism
DefaultGroupName=AgyPrism
DisableProgramGroupPage=yes
UsePreviousTasks=no
LicenseFile=..\..\LICENSE
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\..\target
OutputBaseFilename=AgyPrism-Setup-{#AppVersion}-windows-x64
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\agyprism.exe
UninstallDisplayName=AgyPrism (Google Antigravity 主题与增强插件)

[Messages]
SetupAppTitle=安装 AgyPrism
SetupWindowTitle=安装 - %1
UninstallAppTitle=卸载 AgyPrism
UninstallAppFullTitle=%1 卸载向导
WelcomeLabel1=欢迎使用 [name] 安装向导
WelcomeLabel2=本向导将在您的电脑上为 Google Antigravity 安装 [name/ver]。%n%n包含四套浅/深色艺术主题包、星尘流光推理等级滑轨、实体试管上下文遥测、5h/周配额面板、对话流光动效与中文界面。%n%n向导将自动配置 Antigravity 调试启动参数，确保安装后即开即用。
ClickNext=点击“下一步”继续，或点击“取消”退出安装。
ButtonNext=下一步(&N) >
ButtonBack=< 上一步(&B)
ButtonInstall=安装(&I)
ButtonCancel=取消
ButtonFinish=完成(&F)
LicenseLabel3=请阅读以下开源许可协议（MIT License）。继续安装即表示您接受该协议条款。
LicenseAccepted=我接受协议(&A)
LicenseNotAccepted=我不接受协议(&D)
WizardSelectDir=选择程序存放位置
SelectDirDesc=安装向导将把 AgyPrism 管理程序存放到以下文件夹（插件将自动注册至 Antigravity 插件目录）。
WizardSelectComponents=选择功能模块
SelectComponentsDesc=请勾选您希望启用的 AgyPrism 功能模块（安装后也可随时在侧边栏 AgyPrism Studio 中热开关）：
SelectComponentsLabel2=勾选需要安装的模块，取消勾选不需要的模块，然后点击“下一步”。
FullInstallation=完整安装（推荐，启用全部主题与遥测增强）
CompactInstallation=精简安装（仅主题与中文界面）
CustomInstallation=自定义模块选择
WizardSelectTasks=选择启动参数配置
SelectTasksDesc=请选择如何为 Antigravity 启用本地主题注入调试参数：
ReadyLabel1=准备开始安装 [name]
ReadyLabel2a=点击“安装”开始将插件部署到 Google Antigravity，或点击“上一步”检查或修改设置。
PreparingDesc=正在准备安装 [name]...
InstallingLabel=正在安装并配置 [name] 到 Antigravity，请稍候...
FinishedHeadingLabel=[name] 安装完成
FinishedLabelNoIcons=向导已完成 [name] 的安装与启动参数配置。%n%n建议保持勾选下方选项，点击“完成”后将自动检测并以主题模式启动（或重启恢复）Antigravity。
ClickFinish=点击“完成”退出安装向导。
ConfirmUninstall=您确定要从 Google Antigravity 中完全卸载 %1 并恢复原生界面与快捷方式吗？
UninstalledAll=%1 已成功从您的电脑与 Antigravity 中卸载。

[Types]
Name: "full"; Description: "完整安装（推荐：主题 + 中文界面 + 试管遥测与滑轨 + 缩放快捷键）"
Name: "compact"; Description: "精简安装（仅主题外观 + 中文界面）"
Name: "custom"; Description: "自定义选择模块"; Flags: iscustom

[Components]
Name: "theme"; Description: "艺术主题与动态场景（宣墨 / 星空 / 印象厚涂 / 原生纯净 + WebGL2 合成器）"; Types: full compact custom
Name: "i18n"; Description: "中文界面汉化（3,800+ 词条全界面中文化）"; Types: full compact custom
Name: "metrics"; Description: "试管遥测与模型增强（实体试管上下文、5h/周配额、推理等级滑轨、≥90% 压缩提醒与对话流光）"; Types: full custom
Name: "fixes"; Description: "缩放快捷键增强（补齐 Ctrl + - / = / 0 界面缩放）"; Types: full custom

[Tasks]
Name: "patchshortcuts"; Description: "为现有 Antigravity 快捷方式（桌面 / 开始菜单 / 任务栏）自动挂载启动参数（推荐：直开免重启，不中断登录）"; GroupDescription: "启动参数激活方式："
Name: "autorelaunch"; Description: "开启冷启动自动补齐参数（可选：从命令行无参启动时自动重启补齐）"; GroupDescription: "启动参数激活方式："; Flags: unchecked
Name: "launcher"; Description: "额外在桌面创建独立的「Antigravity (AgyPrism)」快捷方式"; GroupDescription: "可选快捷方式："; Flags: unchecked

[Files]
Source: "{#BinPath}"; DestDir: "{app}"; DestName: "agyprism.exe"; Flags: ignoreversion
Source: "..\..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion

[Run]
Filename: "{app}\agyprism.exe"; Parameters: "{code:GetInstallArgs}"; StatusMsg: "正在配置插件与启动参数..."; Flags: runhidden waituntilterminated
Filename: "{app}\agyprism.exe"; Parameters: "activate"; Description: "立即激活主题（保持普通用户权限运行，不干扰账号登录与 OAuth 回调）"; Flags: postinstall runasoriginaluser runhidden nowait skipifsilent

[UninstallRun]
Filename: "{app}\agyprism.exe"; Parameters: "uninstall"; RunOnceId: "UninstallAgyPrismPlugin"; Flags: runhidden waituntilterminated

[Code]
function GetInstallArgs(Param: String): String;
var
  Features: String;
begin
  Features := '';
  if WizardIsComponentSelected('theme') then
    Features := Features + 'theme,';
  if WizardIsComponentSelected('i18n') then
    Features := Features + 'i18n,';
  if WizardIsComponentSelected('metrics') then
    Features := Features + 'metrics,';
  if WizardIsComponentSelected('fixes') then
    Features := Features + 'fixes,';

  if Length(Features) > 0 then
    Delete(Features, Length(Features), 1)
  else
    Features := 'all';

  Result := 'install --only ' + Features;
  if WizardIsTaskSelected('patchshortcuts') then
    Result := Result + ' --patch-shortcuts';
  if WizardIsTaskSelected('autorelaunch') then
    Result := Result + ' --auto-relaunch=true'
  else
    Result := Result + ' --auto-relaunch=false';
  if WizardIsTaskSelected('launcher') then
    Result := Result + ' --with-launcher';
end;