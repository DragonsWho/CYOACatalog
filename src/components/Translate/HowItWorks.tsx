// The rules, in English and Korean. Shown on the hub and in the desk's help dialog.

import { Fragment, ReactNode } from 'react';
import { Box, Paper, Typography } from '@mui/material';
import ThumbUpAltOutlinedIcon from '@mui/icons-material/ThumbUpAltOutlined';
import ThumbDownAltOutlinedIcon from '@mui/icons-material/ThumbDownAltOutlined';
import { useT } from './i18n';
import { KIND_ICON, PickIcon, SignoffIcon } from './icons';

const inlineIcon = { fontSize: '1.15em', verticalAlign: '-0.2em', mx: 0.25 } as const;

// Looks like the toolbar's Pick text button, so the reader recognises it in the desk.
function PickBadge({ label }: { label: string }) {
  return (
    <Box component="span" sx={{
      display: 'inline-flex', alignItems: 'center', gap: 0.5, px: 0.75, mx: 0.25, border: 1, borderColor: 'warning.main',
      color: 'warning.main', borderRadius: 1, fontSize: '0.8em', fontWeight: 500, textTransform: 'uppercase', verticalAlign: 'middle', lineHeight: 1.6,
    }}>
      <PickIcon sx={{ fontSize: '1.2em' }} />{label}
    </Box>
  );
}

export default function HowItWorks() {
  const t = useT();
  // [pick] [up] [down] [image] [layout] [minor] [signoff] in a string become the desk's own icons.
  const icons: Record<string, ReactNode> = {
    pick: <PickBadge label={t('Pick text', '텍스트 선택')} />,
    up: <ThumbUpAltOutlinedIcon sx={inlineIcon} />,
    down: <ThumbDownAltOutlinedIcon sx={inlineIcon} />,
    image: <KIND_ICON.image_text sx={inlineIcon} />,
    layout: <KIND_ICON.layout sx={inlineIcon} />,
    minor: <KIND_ICON.minor_image sx={{ ...inlineIcon, color: 'error.main' }} />,
    signoff: <SignoffIcon sx={{ ...inlineIcon, color: 'success.main' }} />,
  };
  const item = (en: string, ko: string) => (
    <li style={{ marginBottom: 6 }}>
      {t(en, ko).split(/\[(\w+)\]/).map((part, i) => <Fragment key={i}>{i % 2 ? icons[part] ?? `[${part}]` : part}</Fragment>)}
    </li>
  );
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" sx={{ mb: 1 }}>{t('How it works', '이용 방법')}</Typography>
      <Box component="ul" sx={{ pl: 2.5, m: 0, '& li': { typography: 'body2' } }}>
        {item('Each week a few machine-translated games go up here. Play them like normal games: the translation is shown right inside the game.',
          '매주 기계 번역된 게임 몇 개가 올라옵니다. 평소처럼 플레이하세요. 번역은 게임 안에 바로 표시됩니다.')}
        {item('See a bad line? Turn on [pick] and click (on a phone: tap) the line in the game – it opens next to the game. Write a better version and a short reason.',
          '어색한 문장이 보이면 [pick] 버튼을 켜고 게임에서 그 문장을 클릭하세요 (휴대폰에서는 탭). 게임 옆에 그 줄이 열립니다. 더 나은 번역과 짧은 이유를 적어 주세요.')}
        {item('Many fixes at once: paste lines in the quick box, one fix per line:  bad translation \\\\ better version \\\\ why',
          '여러 개를 한 번에: 빠른 입력 칸에 한 줄에 하나씩 붙여 넣으세요:  어색한 번역 \\\\ 고친 문장 \\\\ 이유   (₩₩도 됩니다)')}
        {item('Everyone sees all suggestions on the Wall. Vote [up] / [down] and discuss. A suggestion with +3 votes goes into the game by itself; trusted proofreaders can apply at once.',
          '모든 제안은 "게시판"에서 모두가 봅니다. [up] / [down] 로 투표하고 의견을 나누세요. +3 표를 받은 제안은 자동으로 게임에 반영되고, 신뢰 검수자는 바로 반영할 수 있습니다.')}
        {item('Every change is logged with its author and can be reverted, so be bold.',
          '모든 변경은 작성자와 함께 기록되고 되돌릴 수 있으니 부담 갖지 마세요.')}
        {item('Whole-game wishes ("call the Orcs Okrs everywhere", "the heroine speaks casually") go to Wishes – we turn them into batches of fixes. Names and terms live in the Glossary.',
          '게임 전체에 대한 요청("오크를 모두 오크족으로", "여주인공은 반말")은 "요청"에 남겨 주세요. 한꺼번에 고쳐서 올립니다. 이름과 용어는 "용어집"에 있습니다.')}
        {item('Text baked into a picture or a broken layout? Use the [image] text in image / [layout] layout buttons on the line.',
          '그림 속 글자나 깨진 레이아웃은 줄의 [image] 그림 속 글자 / [layout] 레이아웃 버튼으로 알려 주세요.')}
        {item('A picture shows a child or someone who looks underage? Pick the picture in the game and press [minor] on its line. You can attach a replacement picture.',
          '그림에 아이나 미성년자로 보이는 인물이 나오나요? 게임에서 그 그림을 선택하고 줄의 [minor] 버튼을 눌러 주세요. 교체할 그림도 올릴 수 있어요.')}
        {item('When you have played the game through, press [signoff] "I played it through". Three sign-offs and no open disputes = the game is ready and gets published with your names in the credits.',
          '게임을 끝까지 해 봤다면 [signoff] "끝까지 해 봤어요"를 눌러 주세요. 서명 3개 + 남은 논쟁 없음 = 완료! 여러분의 이름이 크레딧에 들어가 게시됩니다.')}
        {item('Points: 10 per applied fix, 2 per suggestion, 1 per vote or comment, 20 per sign-off, 1 per 25 lines read.',
          '점수: 반영된 수정 10점, 제안 2점, 투표·댓글 1점, 서명 20점, 읽은 25줄마다 1점.')}
      </Box>
    </Paper>
  );
}
