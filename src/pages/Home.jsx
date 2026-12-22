import { useSearchParams } from 'react-router-dom';
import HomeIdea3 from '@/pages/HomeIdea3';
import HomeIdea4 from '@/pages/HomeIdea4';

// SOLO ANTEPRIMA: la proposta nuova e quella di prima, per confrontarle.
export default function Home() {
  const [par, setPar] = useSearchParams();
  const idea = par.get('idea') === '3' ? '3' : '4';
  const Pagina = idea === '3' ? HomeIdea3 : HomeIdea4;
  return (
    <>
      <div className="hn-prova" role="group" aria-label="Proposte">
        {[['4', 'Versione nuova'], ['3', 'Quella di prima']].map(([n, t]) => <button key={n} type="button" aria-pressed={idea === n} onClick={() => { setPar({ idea: n }); window.scrollTo(0, 0); }}>{t}</button>)}
      </div>
      <Pagina key={idea} />
    </>);
}
