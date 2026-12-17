import Link from 'next/link';
import type { CourseDetail } from '@ln/types';
import { formatTopicDate } from '@/server/content/plan';
import type { CourseProgress } from '@/server/modules/teaching-progress';
import { EnrollButton } from './enroll-button';

/**
 * 课程卡。
 *
 * 原先「我教的课程」和「教学进度」是首页上下两块：同一门课出现两次，
 * 读者得先把两个方块对上号才知道进度说的是哪门课。
 * 现在进度直接长在课程卡里——一门课一张卡，标题、班级与进度是一个整体。
 */
export function CourseCard({
  course,
  action,
  progress,
}: {
  course: CourseDetail;
  action: 'enter' | 'enroll' | 'manage' | 'class';
  progress?: CourseProgress;
}) {
  const published = course.courseware.filter((item) => item.status === 'PUBLISHED');
  const inSession = progress?.marks.some((mark) => mark.state === 'now') ?? false;

  return (
    <article className="course">
      <span className="course__term">{course.term ?? '未标注学期'}</span>
      <h3 className="course__title">
        <Link href={`/courses/${course.id}`}>{course.title}</Link>
      </h3>
      {course.className ? <span className="course__class">{course.className}</span> : null}
      <p className="course__desc">{course.description ?? '尚未填写课程说明。'}</p>

      {progress ? (
        <div className="course__prog">
          <div
            className="course__progbar"
            role="img"
            aria-label={`已讲 ${progress.done} / ${progress.total} 讲，第 ${progress.week} 周`}
          >
            <span style={{ transform: `scaleX(${progress.percent / 100})` }} />
          </div>
          <p className="course__prognums meta-set">
            <span>
              第 {progress.week} / {progress.totalWeeks} 周
            </span>
            <span>
              已讲 {progress.done} / {progress.total} 讲
            </span>
            <span>{progress.percent}%</span>
          </p>
          <p className="course__prognext">
            <span className="course__progtag">{progress.currentNo ? (inSession ? '本次课' : '下一讲') : '已结课'}</span>
            {progress.currentNo ? (
              <>
                <b>
                  {progress.currentNo}. {progress.currentTitle}
                </b>
                {progress.currentDate ? (
                  <span className="course__progwhen">{formatTopicDate(progress.currentDate)}</span>
                ) : null}
              </>
            ) : (
              <span className="course__progwhen">{progress.total} 讲已全部讲完。</span>
            )}
          </p>
        </div>
      ) : null}

      <div className="course__foot">
        <div className="course__nums">
          <span>
            <b>{published.length}</b> 份课件
          </span>
          <span>
            <b>{course.assignments.length}</b> 份作业
          </span>
          <span>
            <b>{course.studentCount}</b> 人
          </span>
        </div>

        {action === 'enroll' ? (
          <EnrollButton courseId={course.id} />
        ) : action === 'class' ? (
          <Link className="ln-btn ln-btn--outline ln-btn--sm" href="/courses#join">
            用班级码加入
          </Link>
        ) : (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {/* 班级已并进课程页，学情在课程页里；给一条直达的路，省得进去再滚 */}
            {action === 'manage' ? (
              <Link className="ln-btn ln-btn--quiet ln-btn--sm" href={`/courses/${course.id}#analytics`}>
                学情
              </Link>
            ) : null}
            <Link className="ln-btn ln-btn--outline ln-btn--sm" href={`/courses/${course.id}`}>
              {action === 'manage' ? '管理课程' : '进入课程'}
            </Link>
          </span>
        )}
      </div>
    </article>
  );
}
