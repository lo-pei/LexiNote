/**
 * 提问预筛：在花钱之前先看一眼这句话值不值得开两次模型调用。
 *
 * 一条完整链路是「规划 + 作答」两次请求。让两次请求去处理一个「？」、
 * 一个「你好」或者一个字，产出必然是一句废话，成本却是实打实的。
 *
 * 这里只拦**零信息量**的输入，判定条件刻意收得极窄：
 *
 *   - 去空白、去标点、去表情之后什么都不剩（「？」「。。。」「👍」）
 *   - 剩下的字符不足 2 个（「？？」已归上一类；「法」「a」归这类）
 *   - 整句恰好是一个寒暄词（「你好」「hi」「在吗」「test」）
 *
 * **不做超领域关键词黑名单。** 判「这句话是不是法律英语问题」是规划那一跳
 * 的职责，本地词表做不到同等准确，而误杀一个真问题的代价远高于省一次调用。
 * 同理也不做前缀/包含匹配：「你好，请解释 consideration」必须放行，
 * 所以寒暄判定要求**整句去标点后完全相等**。
 */

/** 保留字母、数字、汉字；其余（空白、标点、符号、表情）一律视为噪声 */
const NOISE = /[^\p{L}\p{N}\u4e00-\u9fa5]/gu;

/** 整句去噪后恰好等于这些词时，判定为寒暄/试探，不进模型 */
const GREETINGS = new Set([
  '你好', '您好', '你们好', '大家好', '在吗', '在不在', '有人吗',
  'hi', 'hello', 'hey', 'yo', 'test', 'testing',
  '谢谢', '多谢', '感谢', 'thanks', 'thankyou', 'thx',
  '好的', '好', 'ok', 'okay', '嗯', '嗯嗯', '哦', '收到',
  '再见', '拜拜', 'bye',
]);

export type ScreenKind = 'empty' | 'too-short' | 'greeting';

export interface ScreenResult {
  /** 是否可以直接回一句、不开模型 */
  blocked: boolean;
  kind?: ScreenKind;
  /** 拦下时该回的话；放行时为空串 */
  reply: string;
}

/** 去掉噪声后剩下的实质字符 */
export function coreText(input: string): string {
  return (input ?? '').normalize('NFKC').replace(NOISE, '');
}

const PASS: ScreenResult = { blocked: false, reply: '' };

/**
 * 判断一句提问是否值得开模型。
 *
 * 只处理纯文本；调用方要保证带附件时不要过这一关——附件本身就是内容，
 * 「这段帮我翻译」只有六个字，但份量完全够。
 */
export function screenQuestion(input: string): ScreenResult {
  const core = coreText(input);

  if (!core) {
    return {
      blocked: true,
      kind: 'empty',
      reply: '我没有看到具体的问题。可以问我课文难点、术语辨析、判例要旨，或者「我这周该复习什么」。',
    };
  }

  // 寒暄判定放在长度判定之前：'嗯'、'哦'、'好' 都只有一个字，
  // 先查长度会让它们掉进「太短了」，而它们其实是很明确的寒暄。
  if (GREETINGS.has(core.toLowerCase())) {
    return {
      blocked: true,
      kind: 'greeting',
      reply: '你好。我可以帮你理解课文与判例、解释法律术语、查站内资料，也能告诉你复习进度和待办作业。想问什么？',
    };
  }

  if (core.length < 2) {
    return {
      blocked: true,
      kind: 'too-short',
      reply: '这个问题太短了，我不太确定你想问什么。补一句完整的话，或者直接说一个术语名也行。',
    };
  }

  return PASS;
}