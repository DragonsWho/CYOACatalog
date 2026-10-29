// The rules, in English and Korean. Shown on the hub and in the desk's help dialog.
// phone: full screen without the card frame, phone wording (the square pipette, a tap).

import { Fragment, ReactNode } from 'react';
import { Box, Paper, Typography } from '@mui/material';
import ThumbUpAltOutlinedIcon from '@mui/icons-material/ThumbUpAltOutlined';
import ThumbDownAltOutlinedIcon from '@mui/icons-material/ThumbDownAltOutlined';
import OutlinedFlagIcon from '@mui/icons-material/OutlinedFlag';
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

// The phone's picker button, so the reader recognises it over the game.
function PickSquare() {
  return (
    <Box component="span" sx={{ display: 'inline-grid', placeItems: 'center', width: '1.6em', height: '1.6em', mx: 0.25, borderRadius: '5px', bgcolor: '#7c1d2b', color: '#fff', verticalAlign: '-0.45em' }}>
      <PickIcon sx={{ fontSize: '1.05em' }} />
    </Box>
  );
}

export default function HowItWorks({ phone }: { phone?: boolean }) {
  const t = useT();
  // [pick] [up] [down] [minor] [signoff] [flag] in a string become the desk's own icons.
  const icons: Record<string, ReactNode> = {
    pick: phone ? <PickSquare /> : <PickBadge label={t('Pick text', '텍스트 선택')} />,
    up: <ThumbUpAltOutlinedIcon sx={inlineIcon} />,
    down: <ThumbDownAltOutlinedIcon sx={inlineIcon} />,
    minor: <KIND_ICON.minor_image sx={{ ...inlineIcon, color: 'error.main' }} />,
    signoff: <SignoffIcon sx={{ ...inlineIcon, color: 'success.main' }} />,
    flag: <OutlinedFlagIcon sx={inlineIcon} />,
  };
  const item = (en: string, ko: string) => (
    <li style={{ marginBottom: 6 }}>
      {t(en, ko).split(/\[(\w+)\]/).map((part, i) => <Fragment key={i}>{i % 2 ? icons[part] ?? `[${part}]` : part}</Fragment>)}
    </li>
  );
  return (
    <Paper variant="outlined" sx={phone ? { p: 2, border: 0, borderRadius: 0, bgcolor: 'transparent' } : { p: 2 }}>
      {!phone && <Typography variant="h6" sx={{ mb: 1 }}>{t('How it works', '이용 방법')}</Typography>}
      <Box component="ul" sx={{ pl: phone ? 0 : 2.5, m: 0, '& li': { typography: 'body2' } }}>
        {item('Each week a few machine-translated games go up here. Play them like normal games: the translation is shown right inside the game.',
          '매주 기계 번역된 게임 몇 개가 올라옵니다. 평소처럼 플레이하세요. 번역은 게임 안에 바로 표시됩니다.')}
        {phone
          ? item('See a bad line? Tap [pick] at the bottom left of the game, then tap the line – it slides up from below. Write a better version, then a short reason.',
            '어색한 문장이 보이면 게임 왼쪽 아래의 [pick] 버튼을 누르고 그 문장을 탭하세요. 아래에서 편집 창이 올라옵니다. 더 나은 번역을 쓰고, 다음에 짧은 이유를 적어 주세요.')
          : item('See a bad line? Turn on [pick] and click (on a phone: tap) the line in the game – it opens next to the game. Write a better version and a short reason.',
            '어색한 문장이 보이면 [pick] 버튼을 켜고 게임에서 그 문장을 클릭하세요 (휴대폰에서는 탭). 게임 옆에 그 줄이 열립니다. 더 나은 번역과 짧은 이유를 적어 주세요.')}
        {!phone && item('Many fixes at once: paste lines in the quick box, one fix per line:  bad translation \\\\ better version \\\\ why',
          '여러 개를 한 번에: 빠른 입력 칸에 한 줄에 하나씩 붙여 넣으세요:  어색한 번역 \\\\ 고친 문장 \\\\ 이유   (₩₩도 됩니다)')}
        {item('Everyone sees all suggestions in Discussion. Vote [up] / [down] and discuss. A suggestion with +3 votes goes into the game by itself; trusted proofreaders can apply at once.',
          '모든 제안은 "토론"에서 모두가 봅니다. [up] / [down] 로 투표하고 의견을 나누세요. +3 표를 받은 제안은 자동으로 게임에 반영되고, 신뢰 검수자는 바로 반영할 수 있습니다.')}
        {item('Every change is logged with its author and can be reverted, so be bold.',
          '모든 변경은 작성자와 함께 기록되고 되돌릴 수 있으니 부담 갖지 마세요.')}
        {item('Whole-game wishes ("always write Mana with a capital M", "the heroine speaks casually") go to Discussion as a wish – the coordinator decides, AI turns accepted ones into batches of fixes. Names and terms live in the Glossary.',
          '게임 전체에 대한 요청("Mana는 항상 대문자 M으로", "여주인공은 반말")은 "토론"에 요청으로 남겨 주세요. 코디네이터가 결정하고, 수락된 요청은 AI가 한꺼번에 고쳐서 올립니다. 이름과 용어는 "용어집"에 있습니다.')}
        {item('Text baked into a picture or a broken layout? Open the line and use [flag] Report a problem.',
          '그림 속 글자나 깨진 레이아웃은 그 줄을 열고 [flag] 문제 알리기로 알려 주세요.')}
        {item('A picture shows a child or someone who looks underage? Pick the picture in the game, then [flag] Report a problem → [minor] A picture shows a minor. You can attach a replacement picture.',
          '그림에 아이나 미성년자로 보이는 인물이 나오나요? 게임에서 그 그림을 선택하고 [flag] 문제 알리기 → [minor] 그림에 미성년자가 있어요를 누르세요. 교체할 그림도 올릴 수 있어요.')}
        {item('When you have finished the game, press [signoff] "Finished the game". Three sign-offs and no open disputes = the game is ready and gets published with your names in the credits.',
          '게임을 끝까지 해 봤다면 [signoff] "게임을 끝냈어요"를 눌러 주세요. 서명 3개 + 남은 논쟁 없음 = 완료! 여러분의 이름이 크레딧에 들어가 게시됩니다.')}
        {item('Points: 10 per applied fix, 2 per suggestion, 1 per vote or comment, 20 per sign-off, 1 per 25 lines read.',
          '점수: 반영된 수정 10점, 제안 2점, 투표·댓글 1점, 서명 20점, 읽은 25줄마다 1점.')}
      </Box>
    </Paper>
  );
}
