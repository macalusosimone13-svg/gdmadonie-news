import { useSearchParams } from 'react-router-dom';
import HomeIdea1 from '@/pages/HomeIdea1';
import HomeIdea2 from '@/pages/HomeIdea2';
import HomeIdea3 from '@/pages/HomeIdea3';

// SOLO ANTEPRIMA: tre proposte per il feed, si scelgono con ?idea=1, 2 o 3.
export default function Home() {
  const [par, setPar] = useSearchParams();
  const idea = ['1', '2', '3'].includes(par.get('idea')) ? par.get('idea') : '1';
  const Pagina = { 1: HomeIdea1, 2: HomeIdea2, 3: HomeIdea3 }[idea];
  return (
    <>
      <div className="hn-prova" role="group" aria-label="Proposte">
        {['1', '2', '3'].map((n) => <button key={n} type="button" aria-pressed={idea === n} onClick={() => { setPar({ idea: n }); window.scrollTo(0, 0); }}>Proposta {n}</button>)}
      </div>
      <Pagina key={idea} />
    </>);
}
