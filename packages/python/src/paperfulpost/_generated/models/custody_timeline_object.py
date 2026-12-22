from enum import Enum

class CustodyTimelineObject(str, Enum):
    CUSTODY_TIMELINE = "custody_timeline"

    def __str__(self) -> str:
        return str(self.value)
