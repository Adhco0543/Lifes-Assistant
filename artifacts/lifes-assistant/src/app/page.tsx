
import EnhancedApp from '../components/EnhancedApp';
import { Suspense } from 'react';

function PageContent() {
  return <EnhancedApp />;
}

export default function HomePage() {
  return (
    <Suspense fallback={
      <div className="viewport-scroll" style={{
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        background: 'linear-gradient(135deg, #4171ff 0%, #00d4ff 100%)',
        color: 'white',
        fontSize: '1.5rem'
      }}>
        Loading...
      </div>
    }>
      <PageContent />
    </Suspense>
  );
}
