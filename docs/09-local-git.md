# Windows 本地项目与 Git

## 安装

1. 将 Windows 迁移包完整解压到一个新的临时目录。不要直接解压到已有项目上。保留隐藏的 `.git` 和 `.agents`。
2. 在解压后的最外层双击 `Install-LabNote.cmd`。它用 Python 3.10 或以上版本校验文件并复制到 D 盘。已有 Git 时还会检查历史和工作区。安装不联网、不修改系统设置，也不初始化实验记录库。
3. 在 Codex 打开窗口最后显示的本地文件夹。默认是 `D:\LabNote`。该目录已有内容时，安装程序尝试使用 `D:\LabNote-Git`。两处都有内容时不会覆盖，检测到同版已安装时也不会再次复制。
4. 没有 D 盘或无法运行安装程序时，直接把解压得到的整个 `LabNote` 文件夹移到一个全新的位置，再在 Codex 中打开它。在文件夹中直接双击 `Preview\dashboard\index.html` 可查看虚构示例。项目的命令行工具需要 Python 3.10+。Git 命令需要 [Git for Windows](https://git-scm.com/download/win)。

## 验收本地版本

在新项目根目录打开 PowerShell，依次运行以下只读检查。

```powershell
git status --short --branch
git log -2 --oneline --decorate
git fsck --full
git remote -v
```

首次安装后应看到 `main` 分支，工作区干净。标签 `workflow-v1-draft` 对应迁移前的源文件，`v0.1.0` 对应本地迁移版。此版本号只标记软件快照。迁移包没有配置远程推送地址。可选的自动化测试命令为 `py -3 -B -m unittest discover -s tests -v`，仅使用临时的虚构数据。

## 后续修改与备份

在本地项目中保存文件后，Git 才能看到这些变化。每次提交只选本次需要的项目文件。下面以修改 README 为例。

```powershell
git status --short
git diff -- README.md
git add -- README.md
git diff --cached --stat
git commit -m "Update project instructions"
```

若 Git 提示缺少身份，请在当前仓库用 `git config user.name` 和 `git config user.email` 分别设置你自己的提交信息。不会自动将当前云端对话的新内容同步到本机。在本地项目中继续开发，可直接让 Codex 检查改动并为本次工作提交一个版本。

另存带日期的 Git 备份时，在项目目录运行以下命令。请把生成的文件另存到安全的备份介质。

```powershell
$backup = "..\LabNote-$(Get-Date -Format yyyyMMdd-HHmmss).bundle"
git bundle create $backup --all
git bundle verify $backup
```

独立的 Git 备份只含已提交的源文件和历史。在备份文件所在位置，用 `git clone -b main .\LabNote-v0.1.0.bundle .\LabNote-Recovered` 可以将发布时的备份恢复到新目录。该克隆会把备份文件当成本地来源。

## 文件边界

- `Preview` 是迁移包随附的离线预览和旧版本。历史示例位于 `Preview\History`。部分旧页面依赖原宿主环境，作为历史资料保存。Git 单独备份不包含预览目录，请保留完整迁移包。
- 项目 Git 只管理软件、Skill、说明、空模板、测试和虚构示例。真实实验数据、私人数据库、原始上传文件和完整聊天记录都不在包中。真实数据另存于仓库之外，需要其自身的备份。Git 忽略规则不能替代隐私核对。
