import { createRoot } from 'react-dom/client';
import CollectionsClient from '../../app/(app)/collections/collections-client';
import '../../app/globals.css';
import '../../app/mail-workspace.css';
import '../../app/secondary-workspace.css';

const collectionId = new URLSearchParams(window.location.search).get('collection') || undefined;
createRoot(document.getElementById('root')!).render(<main className="pilot-content"><CollectionsClient collectionId={collectionId} /></main>);
