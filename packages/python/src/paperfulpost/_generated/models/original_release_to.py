from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..types import UNSET, Unset






T = TypeVar("T", bound="OriginalReleaseTo")



@_attrs_define
class OriginalReleaseTo:
    """ Who receives the original, at a US address. Sealed under the request's key and deleted 90 days after the release.

        Attributes:
            line1 (str):
            city (str):
            state (str):
            postal_code (str):
            name (str):
            line2 (str | Unset):
     """

    line1: str
    city: str
    state: str
    postal_code: str
    name: str
    line2: str | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        line1 = self.line1

        city = self.city

        state = self.state

        postal_code = self.postal_code

        name = self.name

        line2 = self.line2


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "line1": line1,
            "city": city,
            "state": state,
            "postal_code": postal_code,
            "name": name,
        })
        if line2 is not UNSET:
            field_dict["line2"] = line2

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        line1 = d.pop("line1")

        city = d.pop("city")

        state = d.pop("state")

        postal_code = d.pop("postal_code")

        name = d.pop("name")

        line2 = d.pop("line2", UNSET)

        original_release_to = cls(
            line1=line1,
            city=city,
            state=state,
            postal_code=postal_code,
            name=name,
            line2=line2,
        )


        original_release_to.additional_properties = d
        return original_release_to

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
