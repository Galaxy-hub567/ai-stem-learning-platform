import { Engraving, type Instrument } from './Engraving'
import './folio.css'

export function FolioFigure({ instrument }: { instrument: Instrument }) {
  return <span className="folio-figure" aria-hidden="true"><Engraving instrument={instrument} /></span>
}
