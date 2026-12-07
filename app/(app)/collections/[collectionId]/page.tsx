import CollectionsClient from '../collections-client';

export const dynamic = 'force-dynamic';

export default async function CollectionPage({ params }: { params: Promise<{ collectionId: string }> }) {
  const { collectionId } = await params;
  return <CollectionsClient collectionId={collectionId} />;
}
