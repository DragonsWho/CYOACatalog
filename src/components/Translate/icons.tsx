// One icon per concept across the desk (MUI icons, like the rest of the site; no emoji).

import type { ReactElement } from 'react';
import { Chip, ChipProps } from '@mui/material';
import type { SvgIconComponent } from '@mui/icons-material';
import ColorizeIcon from '@mui/icons-material/Colorize';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import CommentOutlinedIcon from '@mui/icons-material/CommentOutlined';
import PublicIcon from '@mui/icons-material/Public';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import AspectRatioIcon from '@mui/icons-material/AspectRatio';
import HideImageOutlinedIcon from '@mui/icons-material/HideImageOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import BalanceIcon from '@mui/icons-material/Balance';
import HourglassEmptyIcon from '@mui/icons-material/HourglassEmpty';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import NotesIcon from '@mui/icons-material/Notes';
import SmartToyOutlinedIcon from '@mui/icons-material/SmartToyOutlined';
import MilitaryTechOutlinedIcon from '@mui/icons-material/MilitaryTechOutlined';
import DrawOutlinedIcon from '@mui/icons-material/DrawOutlined';
import SpaOutlinedIcon from '@mui/icons-material/SpaOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import HowToVoteOutlinedIcon from '@mui/icons-material/HowToVoteOutlined';
import type { CommentKind } from './api';

export const PickIcon = ColorizeIcon;
export const OpenSuggestionsIcon = ChatBubbleOutlineIcon;
export const CommentsIcon = CommentOutlinedIcon;
export const SignoffIcon = TaskAltIcon;
export const TodoIcon = RadioButtonUncheckedIcon;
export const EditedIcon = EditOutlinedIcon;
export const DisputedIcon = BalanceIcon;
export const DeadlineIcon = HourglassEmptyIcon;
export const ReadersIcon = PeopleOutlineIcon;
export const LinesIcon = NotesIcon;
export const ReadIcon = VisibilityOutlinedIcon;
export const LlmIcon = SmartToyOutlinedIcon;

export const KIND_ICON: Record<CommentKind, SvgIconComponent> = {
  comment: CommentOutlinedIcon,
  wish: PublicIcon,
  image_text: ImageOutlinedIcon,
  layout: AspectRatioIcon,
  unmatched: HelpOutlineIcon,
  minor_image: HideImageOutlinedIcon,
};

export const BADGE_ICON: Record<string, SvgIconComponent> = {
  applied50: MilitaryTechOutlinedIcon,
  applied10: DrawOutlinedIcon,
  applied1: SpaOutlinedIcon,
  seen500: VisibilityOutlinedIcon,
  votes30: HowToVoteOutlinedIcon,
  signoff: TaskAltIcon,
};

// Small chip with a leading icon: `<IconChip icon={EditedIcon} label={3} />`.
export function IconChip({ icon: Icon, sx, ...rest }: Omit<ChipProps, 'icon'> & { icon: SvgIconComponent }): ReactElement {
  return <Chip size="small" icon={<Icon sx={{ fontSize: 16 }} />} sx={sx} {...rest} />;
}
