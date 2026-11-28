/* ============================================================
   错误文案映射（app/js/format-error-map.js）
   ------------------------------------------------------------
   为什么单独成文件：
     后端的错误码是给程序看的，用户需要的是"我现在该做什么"。
     把映射集中在这里，可以：
       1) 让每条错误都有标题 + 具体原因 + 1~3 条可执行建议；
       2) 单元测试直接断言"每个后端错误码都有中文文案"；
       3) 避免在渲染逻辑里散落 if/else 与硬编码文案。
   约束：文案里不出现十六进制错误码、不出现堆栈、不出现本机绝对路径。
   ============================================================ */
'use strict';

const ERROR_CATALOG = {
  FILE_NOT_FOUND: {
    title: '找不到这个文件',
    reason: '文件可能已被移动、重命名或删除。',
    actions: ['点击「重新选择」再挑一次文件', '如果文件在移动硬盘或网盘里，请先确认它已同步到本地']
  },
  FILE_PERMISSION: {
    title: '没有读取权限',
    reason: '文件正被其他程序独占，或当前账户无权访问。',
    actions: ['关闭正在使用该文件的软件（如 Photoshop、播放器）后重试', '把文件复制到桌面再转换']
  },
  NOT_A_FILE: {
    title: '选中的是文件夹',
    reason: '转换只接受单个文件，不能直接拖入文件夹。',
    actions: ['打开文件夹，选中里面的文件后再拖进来']
  },
  FILE_EMPTY: {
    title: '文件是空的',
    reason: '这个文件大小为 0 字节，没有任何可转换的内容。',
    actions: ['确认文件是否下载完整', '重新导出一次源文件']
  },
  FILE_TOO_LARGE: {
    title: '文件太大',
    reason: '超过了本工具单文件的体积上限（图片 512MB / 视频 8GB）。',
    actions: ['先用原软件压缩或裁剪，再转换', '视频可先剪成几段分别转换']
  },
  FILE_TRUNCATED: {
    title: '文件内容不完整',
    reason: '文件头不足，通常是下载中断或复制过程被打断。',
    actions: ['重新获取一份完整的文件', '如果是 U 盘拷贝的，请检查 U 盘是否有坏块']
  },
  FORMAT_UNRECOGNIZED: {
    title: '认不出这个文件的格式',
    reason: '文件内容不符合任何已知的图片/视频特征，可能已损坏或被加密。',
    actions: ['用原软件打开确认文件是否正常', '另存为常见格式（如 PNG、MP4）后再试', '确认拖入的不是快捷方式（.lnk）或压缩包']
  },
  FORMAT_AMBIGUOUS: {
    title: '文件格式有歧义，已拒绝处理',
    reason: '同一个文件同时符合多种格式特征，这是文件被刻意构造的典型迹象。',
    actions: ['请确认文件来源可信', '用杀毒软件扫描后再试', '如确属正常文件，请用原软件重新导出']
  },
  KIND_MISMATCH: {
    title: '文件类型不对',
    reason: '当前是图片转换页，但拖入的是视频（或反之）。',
    actions: ['点击顶部「视频」/「图片」切换到对应页签', '或换一个文件']
  },
  EXTENSION_MISMATCH: {
    title: '扩展名和真实内容不一致',
    reason: '文件被改过扩展名，例如把 .exe 改成 .jpg。',
    actions: ['确认文件来源是否可信', '用原软件重新导出为正确格式']
  },
  IMAGE_TOO_LARGE: {
    title: '图片尺寸过大',
    reason: '像素总量超过 1.2 亿，继续解码可能耗尽内存。',
    actions: ['先用看图软件缩小尺寸', '如果是相机 RAW，请先导出为 JPEG 再转换']
  },
  NO_VIDEO_STREAM: {
    title: '文件里没有视频画面',
    reason: '这个文件只有音频轨道，或视频轨道已损坏。',
    actions: ['确认拖入的是视频文件而不是音频', '用播放器打开看看是否只有声音']
  },
  ENCODER_MISSING: {
    title: '当前引擎不支持这个目标格式',
    reason: '便携版引擎出于许可合规，未内置该格式的编码器。',
    actions: ['换一个目标格式（如 MP4 / WebP / AVIF）', '如必须使用该格式，请用专业软件导出']
  },
  DECODE_FAILED: {
    title: '无法解码这个文件',
    reason: '文件可能已损坏，或使用了引擎不支持的编码参数。',
    actions: ['用播放器/看图软件确认文件能否正常打开', '换一种目标格式试试', '重新导出一份源文件']
  },
  PROBE_FAILED: {
    title: '读不出视频信息',
    reason: '文件结构损坏，或封装格式不被识别。',
    actions: ['用播放器确认文件是否可播放', '尝试用原软件重新封装为 MP4']
  },
  CONVERT_FAILED: {
    title: '转换没有成功',
    reason: '引擎在处理这个文件时出错，常见于异常编码或文件损坏。',
    actions: ['换一种目标格式再试一次', '降低分辨率/质量后重试', '重新导出一份源文件']
  },
  TIMEOUT: {
    title: '处理超时',
    reason: '文件过大或复杂度超出预期，已自动终止以免占满电脑。',
    actions: ['把视频剪短或降低分辨率后重试', '关闭其他占用 CPU 的程序', '图片请先缩小尺寸']
  },
  ABORTED: {
    title: '任务已取消',
    reason: '你手动取消了这次转换。',
    actions: ['需要的话重新点击「开始转换」即可']
  },
  CANCELLED: {
    title: '任务已取消',
    reason: '你手动取消了这次转换。',
    actions: ['需要的话重新点击「开始转换」即可']
  },
  ENGINE_MISSING: {
    title: '转换引擎未就绪',
    reason: '随包的 FFmpeg / ImageMagick 组件缺失或不完整。',
    actions: ['重新安装完整版本（不要只复制单个 exe）', '确认安装目录没有被杀毒软件隔离文件']
  },
  FORMAT_READONLY: {
    title: '该格式只能读、不能写',
    reason: '受专利或引擎限制，这个格式只能作为输入。',
    actions: ['把目标格式改成可写格式（如 PNG / JPEG / MP4）']
  },
  BAD_TARGET: {
    title: '目标格式无效',
    reason: '请求里指定的目标格式不在支持列表内。',
    actions: ['刷新页面后重新选择格式']
  },
  BAD_PATH: {
    title: '文件路径无效',
    reason: '路径中包含不允许的字符。',
    actions: ['把文件重命名为只含中文、字母、数字、空格的名字后重试']
  },
  UPLOAD_TOO_LARGE: {
    title: '文件超过上限',
    reason: '上传时就被拦截，未写入磁盘。',
    actions: ['压缩或裁剪后再试']
  },
  NO_FILE: {
    title: '没有收到文件',
    reason: '上传内容为空，可能是拖拽中断。',
    actions: ['重新拖入文件，或点击「选择文件」']
  },
  QUEUE_FULL: {
    title: '任务队列已满',
    reason: '同时排队的任务过多，为保护内存已暂停接收新任务。',
    actions: ['等待当前任务完成后再提交', '一次先转换少量文件']
  },
  PATH_ESCAPE: {
    title: '拒绝访问该路径',
    reason: '请求的路径超出了允许的目录范围。',
    actions: ['请重新选择文件，不要手动修改路径']
  },
  DOWNLOAD_EXPIRED: {
    title: '下载链接已失效',
    reason: '转换结果只保留 30 分钟，超时后会自动清理。',
    actions: ['重新转换一次', '转换完成后请尽快下载']
  },
  FILE_GONE: {
    title: '文件已被清理',
    reason: '转换结果已被移动或删除。',
    actions: ['重新转换一次']
  },
  NETWORK: {
    title: '与本地服务的连接中断',
    reason: '工具箱的本地服务可能已退出。',
    actions: ['刷新页面（F5）重试', '如果仍不行，请重新启动工具箱']
  },
  UPLOAD_ABORTED: {
    title: '上传中断了',
    reason: '网络或页面在传输过程中被中断，文件没有完整送达。',
    actions: ['重新拖入一次文件', '如果文件很大，先确认磁盘剩余空间充足']
  },
  FILE_STAT_FAILED: {
    title: '读不到文件信息',
    reason: '文件被占用、路径异常，或所在磁盘暂时不可用。',
    actions: ['关闭可能占用该文件的程序后重试', '把文件复制到桌面再转换']
  },
  BAD_KIND: {
    title: '转换类别无效',
    reason: '请求里的类别既不是图片也不是视频。',
    actions: ['刷新页面后重新选择文件']
  },
  EMPTY_OUTPUT: {
    title: '转换没有产生有效文件',
    reason: '引擎跑完了但没有写出内容，通常是源文件损坏或编码异常。',
    actions: ['用原软件确认文件能正常打开', '换一种目标格式再试', '重新导出一份源文件']
  },
  NO_TEMP_DIR: {
    title: '没有可写的临时目录',
    reason: '系统临时目录被策略设为只读，或磁盘空间不足，转换无法落地文件。',
    actions: ['清理磁盘空间后重试', '如果公司电脑有安全策略，请联系管理员放行临时目录', '以管理员身份重新启动工具箱']
  },
  TOO_MANY_FILES: {
    title: '文件选多了',
    reason: '这个处理每次只接受一个文件，而你选了多个。',
    actions: ['只保留一个文件再点开始', '如果要对多个文件做同样处理，可以逐个进行']
  },
  TOO_FEW_FILES: {
    title: '文件不够',
    reason: '这个处理需要把多个文件放在一起（例如合并），至少要有两个。',
    actions: ['再添加至少一个文件', '确认选中的不是同一个文件']
  },
  BAD_OP: {
    title: '这个功能不可用',
    reason: '请求里带的功能编号在当前版本里不存在，通常是页面缓存过期导致的。',
    actions: ['按 Ctrl+F5 强制刷新页面后重试', '如果仍然报错，说明程序文件不完整，请重新安装']
  },
  OUTPUT_OVERFLOW: {
    title: '处理程序输出异常',
    reason: '转换引擎产生了异常大量的日志，可能是源文件损坏或参数异常，已主动终止以免占满磁盘。',
    actions: ['换一个文件试试，确认不是源文件损坏', '降低分辨率或缩短时长后重试']
  },
  UNKNOWN: {
    title: '处理失败',
    reason: '发生了未预期的错误。',
    actions: ['重试一次', '换一种目标格式', '若持续出现，请重启工具箱']
  }
};

/**
 * 取错误文案。未知 code 回落到 UNKNOWN，保证 UI 永远有话可说。
 * @param {string} code
 * @returns {{title:string, reason:string, actions:string[]}}
 */
function describeError(code) {
  return ERROR_CATALOG[code] || ERROR_CATALOG.UNKNOWN;
}

/* 同一份文件同时供浏览器与 Node 单元测试使用：
   浏览器里挂到 window（渲染层直接调用），Node 里走 module.exports。 */
if (typeof window !== 'undefined') {
  window.ERROR_CATALOG = ERROR_CATALOG;
  window.describeError = describeError;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ERROR_CATALOG, describeError };
}
