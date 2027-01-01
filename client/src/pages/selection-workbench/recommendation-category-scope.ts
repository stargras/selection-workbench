import type { CollectionScope } from './data-source';
import type { Conditions } from './recommendation-model';

type CollectionCategory = Pick<CollectionScope, 'source' | 'categoryLabel'>;

export function collectionCategoryLabel(collection?: CollectionCategory | null): string {
  return collection?.source === 'compass' && typeof collection.categoryLabel === 'string'
    ? collection.categoryLabel.trim()
    : '';
}

export function conditionsForCollectionScope(conditions: Conditions, categoryLabel: string): Conditions {
  return categoryLabel && conditions.category ? { ...conditions, category: '' } : conditions;
}
