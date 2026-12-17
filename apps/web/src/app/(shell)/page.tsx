import { requirePageUser } from '@/lib/session';
import { ChatHome } from '@/components/chat-home';
import { aiStatus } from '@/server/modules/ai/provider';
import { readPrefs } from '@/server/modules/prefs';

export const dynamic = 'force-dynamic';
export const metadata = { title: '首页 · LexiNote' };

/**
 * 首页是对话：问一句，答一句。
 *
 * 课程总览挪到了 `/courses`——首页原先堆着课程卡、进度板、最近文档与讨论区，
 * 每天进来先看到的是一屏目录。现在进来先看到「想读点什么」，
 * 要看课程点侧栏的「课程」。
 *
 * 是否配置了模型在服务端就判掉：未配置时页面照常可进，
 * 只是发送与附件的入口就地提示，不再用整页门禁替换内容。
 * 「本次经过」是否显示也在这里读出后传给客户端，避免首屏闪一下又收起。
 */
export default async function HomePage() {
  const user = await requirePageUser();
  const prefs = readPrefs(user.id);
  return (
    <ChatHome
      name={user.name}
      ai={aiStatus()}
      showTrace={prefs.chat.showTrace}
      initial={{
        mode: prefs.chat.mode,
        thinking: prefs.chat.thinking,
        contextWindow: prefs.chat.contextWindow,
        links: prefs.links,
      }}
    />
  );
}
