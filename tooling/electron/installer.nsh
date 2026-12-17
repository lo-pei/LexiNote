; LexiNote 安装脚本补充片段（由 electron-builder 的 nsis.include 引入）
;
; 三件事：
;   1) 安装时把 data 目录的写权限放开；
;   2) 卸载时保留 data（里面是学习记录），只删程序文件；
;   3) 卸载结束时提示数据位置。
;
; 关于 data 权限：程序装在 Program Files，该目录默认只有管理员可写。
; 用户要求「学习记录放在 exe 旁边、看得见、拷得走」，而运行程序的是普通用户，
; 所以要把 data 的 ACL 改成 Users 可完全控制，否则首次建库就会 EPERM。
; icacls 是系统自带，不需要额外依赖；失败不阻断安装。

!macro customInstall
  CreateDirectory "$INSTDIR\data"
  nsExec::ExecToLog 'icacls "$INSTDIR\data" /grant *S-1-5-32-545:(OI)(CI)F /T'
  Pop $0
  DetailPrint "data 目录写权限设置完成（返回码 $0）"
!macroend

; 接管文件删除。
;
; 为什么要接管：默认行为是 `RMDir /r $INSTDIR`，整目录连根拔起 —— 运行时
; 生成的 data/（学生一学期的记录）会一起没了。electron-builder 正是用
; `customRemoveFiles` 这个宏给包方留的接管口，定义了它，默认的 RMDir 就不执行。
;
; 做法：先把 data 改名挪到 $TEMP，删完再改名挪回来。用 Rename 而不是 CopyFiles，
; 因为 data 里是 70 MB 级数据库，复制既慢又会丢子目录；同一分区内改名是瞬时的。
; 万一 $TEMP 不在同一分区（Rename 跨卷失败），退回复制，保证任何情况下都不丢数据。
!macro customRemoveFiles
  StrCpy $R9 "$INSTDIR\data"
  StrCpy $R8 "$TEMP\lexinote-data-keep"

  ; 清掉上一次可能残留的备份，避免改名失败时混进旧数据
  RMDir /r "$R8"
  StrCpy $R7 "0"
  StrCpy $R6 ""

  ${If} ${FileExists} "$R9\*.*"
    ClearErrors
    Rename "$R9" "$R8"
    ${If} ${Errors}
      DetailPrint "改名失败，改为复制备份"
      CreateDirectory "$R8"
      CopyFiles /SILENT "$R9\*.*" "$R8"
      StrCpy $R7 "1"
    ${Else}
      DetailPrint "学习记录已暂存到 $R8"
      StrCpy $R7 "1"
      StrCpy $R6 "renamed"
    ${EndIf}
  ${EndIf}

  SetOutPath $TEMP
  RMDir /r $INSTDIR

  ${If} $R7 == "1"
    ${If} ${FileExists} "$R8\*.*"
      CreateDirectory "$R9"
      ${If} $R6 == "renamed"
        RMDir "$INSTDIR"
        Rename "$R8" "$R9"
        ${If} ${Errors}
          DetailPrint "还原失败，改为复制回来"
          CreateDirectory "$R9"
          CopyFiles /SILENT "$R8\*.*" "$R9"
        ${EndIf}
      ${Else}
        CopyFiles /SILENT "$R8\*.*" "$R9"
      ${EndIf}
      RMDir /r "$R8"
    ${EndIf}
    DetailPrint "学习记录已保留在 $R9"
  ${EndIf}
!macroend

!macro customUnInstall
  ; 卸载完成后的提示。
  ;
  ; 必须带 /SD IDOK：静默卸载（/S）时 MessageBox 没有默认值会一直等人点，
  ; 表现为卸载器进程挂在后台、文件一个都不删、退出码却是 0（实测过）。
  MessageBox MB_OK|MB_ICONINFORMATION \
    "卸载完成。$\r$\n$\r$\n学习记录保留在：$\r$\n$INSTDIR\data$\r$\n$\r$\n如需彻底清除，请手动删除该文件夹。" \
    /SD IDOK
!macroend