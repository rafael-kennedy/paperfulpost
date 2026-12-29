from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from typing import cast

if TYPE_CHECKING:
  from ..models.event_data_object_type_0 import EventDataObjectType0





T = TypeVar("T", bound="EventData")



@_attrs_define
class EventData:
    """ 
        Attributes:
            object_ (EventDataObjectType0 | None):
     """

    object_: EventDataObjectType0 | None
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.event_data_object_type_0 import EventDataObjectType0 # noqa: PLC0415
        object_: dict[str, Any] | None
        if isinstance(self.object_, EventDataObjectType0):
            object_ = self.object_.to_dict()
        else:
            object_ = self.object_


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "object": object_,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.event_data_object_type_0 import EventDataObjectType0 # noqa: PLC0415
        d = dict(src_dict)
        def _parse_object_(data: object) -> EventDataObjectType0 | None:
            if data is None:
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                object_type_0 = EventDataObjectType0.from_dict(data)



                return object_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(EventDataObjectType0 | None, data)

        object_ = _parse_object_(d.pop("object"))


        event_data = cls(
            object_=object_,
        )


        event_data.additional_properties = d
        return event_data

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
