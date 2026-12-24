// Every icon of the app, by the name Phosphor gives it, and each with one meaning. A new one needs `npm run icons`.
import { Icon, type IconComponent } from './Icon'
import {
  arrowDown,
  arrowLeft,
  arrowRight,
  arrowsOutCardinal,
  arrowUp,
  arrowUUpLeft,
  arrowUUpRight,
  bookOpen,
  caretDown,
  caretLeft,
  caretRight,
  caretUp,
  chat,
  chats,
  check,
  checks,
  circle,
  clockCounterClockwise,
  copy,
  cornersOut,
  cursor,
  dot,
  downloadSimple,
  eye,
  fileText,
  folder,
  frameCorners,
  hand,
  house,
  info,
  key,
  keyboard,
  lifebuoy,
  lightbulb,
  lineSegment,
  listDashes,
  magnifyingGlass,
  mapTrifold,
  minus,
  notePencil,
  paperPlaneTilt,
  pencilSimple,
  percent,
  playFill,
  plus,
  question,
  quotes,
  robot,
  sidebarSimple,
  squaresFour,
  trash,
  warningCircle,
  x,
} from './paths.generated'

export const ArrowDown: IconComponent = (props) => <Icon d={arrowDown} {...props} />
export const ArrowLeft: IconComponent = (props) => <Icon d={arrowLeft} {...props} />
export const ArrowRight: IconComponent = (props) => <Icon d={arrowRight} {...props} />
export const ArrowsOutCardinal: IconComponent = (props) => <Icon d={arrowsOutCardinal} {...props} />
export const ArrowUp: IconComponent = (props) => <Icon d={arrowUp} {...props} />
export const ArrowUUpLeft: IconComponent = (props) => <Icon d={arrowUUpLeft} {...props} />
export const ArrowUUpRight: IconComponent = (props) => <Icon d={arrowUUpRight} {...props} />
export const BookOpen: IconComponent = (props) => <Icon d={bookOpen} {...props} />
export const CaretDown: IconComponent = (props) => <Icon d={caretDown} {...props} />
export const CaretLeft: IconComponent = (props) => <Icon d={caretLeft} {...props} />
export const CaretRight: IconComponent = (props) => <Icon d={caretRight} {...props} />
export const CaretUp: IconComponent = (props) => <Icon d={caretUp} {...props} />
export const Chat: IconComponent = (props) => <Icon d={chat} {...props} />
export const Chats: IconComponent = (props) => <Icon d={chats} {...props} />
export const Check: IconComponent = (props) => <Icon d={check} {...props} />
export const Checks: IconComponent = (props) => <Icon d={checks} {...props} />
export const Circle: IconComponent = (props) => <Icon d={circle} {...props} />
export const ClockCounterClockwise: IconComponent = (props) => <Icon d={clockCounterClockwise} {...props} />
export const Copy: IconComponent = (props) => <Icon d={copy} {...props} />
export const CornersOut: IconComponent = (props) => <Icon d={cornersOut} {...props} />
export const Cursor: IconComponent = (props) => <Icon d={cursor} {...props} />
export const Dot: IconComponent = (props) => <Icon d={dot} {...props} />
export const DownloadSimple: IconComponent = (props) => <Icon d={downloadSimple} {...props} />
export const Eye: IconComponent = (props) => <Icon d={eye} {...props} />
export const FileText: IconComponent = (props) => <Icon d={fileText} {...props} />
export const Folder: IconComponent = (props) => <Icon d={folder} {...props} />
export const FrameCorners: IconComponent = (props) => <Icon d={frameCorners} {...props} />
export const Hand: IconComponent = (props) => <Icon d={hand} {...props} />
export const House: IconComponent = (props) => <Icon d={house} {...props} />
export const Info: IconComponent = (props) => <Icon d={info} {...props} />
export const Key: IconComponent = (props) => <Icon d={key} {...props} />
export const Keyboard: IconComponent = (props) => <Icon d={keyboard} dense {...props} />
export const Lifebuoy: IconComponent = (props) => <Icon d={lifebuoy} {...props} />
export const Lightbulb: IconComponent = (props) => <Icon d={lightbulb} {...props} />
export const LineSegment: IconComponent = (props) => <Icon d={lineSegment} {...props} />
export const ListDashes: IconComponent = (props) => <Icon d={listDashes} {...props} />
export const MagnifyingGlass: IconComponent = (props) => <Icon d={magnifyingGlass} {...props} />
export const MapTrifold: IconComponent = (props) => <Icon d={mapTrifold} {...props} />
export const Minus: IconComponent = (props) => <Icon d={minus} {...props} />
export const NotePencil: IconComponent = (props) => <Icon d={notePencil} {...props} />
export const PaperPlaneTilt: IconComponent = (props) => <Icon d={paperPlaneTilt} {...props} />
export const PencilSimple: IconComponent = (props) => <Icon d={pencilSimple} {...props} />
export const Percent: IconComponent = (props) => <Icon d={percent} {...props} />
/** Filled, because it plays. */
export const Play: IconComponent = (props) => <Icon d={playFill} {...props} />
export const Plus: IconComponent = (props) => <Icon d={plus} {...props} />
export const Question: IconComponent = (props) => <Icon d={question} {...props} />
export const Quotes: IconComponent = (props) => <Icon d={quotes} {...props} />
export const Robot: IconComponent = (props) => <Icon d={robot} {...props} />
/** Mirrored, because the app's sidebar is on the right and Phosphor draws it on the left. */
export const SidebarSimple: IconComponent = (props) => <Icon d={sidebarSimple} mirrored {...props} />
export const SquaresFour: IconComponent = (props) => <Icon d={squaresFour} dense {...props} />
export const Trash: IconComponent = (props) => <Icon d={trash} {...props} />
export const WarningCircle: IconComponent = (props) => <Icon d={warningCircle} {...props} />
export const X: IconComponent = (props) => <Icon d={x} {...props} />
