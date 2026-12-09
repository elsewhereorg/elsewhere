"""Small, explainable interest-based ranking for discovery feeds."""
import math
import re
from collections import Counter
from django.utils import timezone

STOP_WORDS = {
    "about", "after", "again", "also", "because", "been", "before", "being", "could",
    "from", "have", "here", "into", "just", "more", "most", "only", "other", "over",
    "same", "some", "such", "than", "that", "their", "them", "then", "there", "these",
    "they", "this", "those", "through", "under", "very", "what", "when", "where",
    "which", "while", "with", "would", "your", "you", "the", "and", "for", "are",
    "was", "were", "but", "not", "you", "our", "out", "can", "all", "any", "how",
    "its", "it's", "his", "her", "she", "him", "who", "why", "too", "has", "had",
}


def _tokens(value):
    words = re.findall(r"#[\w-]{2,}|[\w-]{3,}", (value or "").lower())
    return [word for word in words if word.startswith("#") or word not in STOP_WORDS]


def rank_for_user(items, user, *, text, author_id, engagement):
    """Rank eligible content using likes, bookmarks, followed authors and freshness."""
    if not user or not user.is_authenticated:
        return sorted(items, key=lambda item: (engagement(item), item.created_at), reverse=True)

    from apps.federation.models import Follow
    from .models import Post, Moment

    liked_posts = Post.objects.filter(reactions__user=user, reactions__kind="like").order_by("-reactions__created_at")[:100]
    saved_posts = Post.objects.filter(bookmarks__user=user).order_by("-bookmarks__created_at")[:100]
    liked_moments = Moment.objects.filter(likes__user=user).order_by("-likes__created_at")[:100]
    interests = Counter()
    for source in list(liked_posts) + list(saved_posts):
        interests.update(_tokens(source.body))
    for source in liked_moments:
        interests.update(_tokens(source.caption + " " + source.alt_text))
    followed_ids = set(Follow.objects.filter(follower=user, accepted=True).values_list("following_id", flat=True))
    now = timezone.now()

    def score(item):
        words = _tokens(text(item))
        affinity = sum(min(interests[word], 3) * (2.5 if word.startswith("#") else 1.0) for word in set(words))
        followed = 2.5 if author_id(item) in followed_ids else 0
        age_days = max(0, (now - item.created_at).total_seconds() / 86400)
        freshness = max(0, 1 - age_days / 30) * 0.6
        popularity = min(math.log1p(max(0, engagement(item))), 4) * 0.3
        return affinity + followed + freshness + popularity

    return sorted(items, key=lambda item: (score(item), item.created_at), reverse=True)
